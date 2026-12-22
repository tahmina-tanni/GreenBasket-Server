import { Types } from "mongoose";
import { AppError } from "../../errors/AppError";
import {
  containsInsensitive,
  definedOnly,
  isDuplicateKeyError,
  paginationMeta,
  uniqueSlug,
} from "../../utils/query";
import { assertStoreMayUse, releaseImages } from "../upload/upload.service";
import { User } from "../user/user.model";
import { IStore, Store } from "./store.model";
import type {
  CreateStoreInput,
  ListStoresQuery,
  ManagerUpdateStoreInput,
  UpdateStoreInput,
} from "./store.validation";

type LeanStore = IStore & { _id: Types.ObjectId };
type ManagerRef = { _id: Types.ObjectId; name: string; email: string };

const PUBLIC_FIELDS =
  "name slug description logo coverImage phone email address city deliveryCharge status createdAt";

/** Public view of a store: never exposes the assigned manager's identity. */
export const toPublicStore = (store: Omit<LeanStore, "manager">) => ({
  id: String(store._id),
  name: store.name,
  slug: store.slug,
  description: store.description ?? null,
  logo: store.logo ?? null,
  coverImage: store.coverImage ?? null,
  phone: store.phone ?? null,
  email: store.email ?? null,
  address: store.address,
  city: store.city,
  deliveryCharge: store.deliveryCharge,
  status: store.status,
  createdAt: store.createdAt,
});

/** Admin / own-manager view: includes the manager reference. */
const toManagedStore = (store: Omit<LeanStore, "manager"> & { manager?: unknown }) => {
  const manager = store.manager as ManagerRef | undefined | null;
  return {
    ...toPublicStore(store),
    manager:
      manager && typeof manager === "object" && "email" in manager
        ? { id: String(manager._id), name: manager.name, email: manager.email }
        : null,
    updatedAt: store.updatedAt,
  };
};

const conflictMessage = "A store with this name already exists, or the manager is already assigned";

/** The manager must exist, be an active Store Manager and not already run another store. */
const resolveAssignableManager = async (managerId: string, currentStoreId?: string) => {
  const manager = await User.findById(managerId).select("role status").lean();
  if (!manager) {
    throw AppError.badRequest("Selected manager does not exist", [
      { path: "manager", message: "Manager not found" },
    ]);
  }
  if (manager.role !== "manager") {
    throw AppError.badRequest("Selected user is not a Store Manager", [
      { path: "manager", message: "User is not a Store Manager" },
    ]);
  }
  if (manager.status !== "active") {
    throw AppError.badRequest("Selected manager account is not active", [
      { path: "manager", message: "Manager account is inactive" },
    ]);
  }

  const assigned = await Store.findOne({ manager: manager._id }).select("_id").lean();
  if (assigned && String(assigned._id) !== currentStoreId) {
    throw AppError.conflict("This manager is already assigned to another store");
  }
  return manager._id;
};

const saveStore = async (store: InstanceType<typeof Store>) => {
  try {
    await store.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) throw AppError.conflict(conflictMessage);
    throw error;
  }
};

/** Applies and saves the given fields, then cleans up any logo or cover upload they replaced. */
const applyStoreFields = async (
  store: InstanceType<typeof Store>,
  fields: Record<string, unknown>,
) => {
  const previous = [store.logo, store.coverImage];
  store.set(definedOnly(fields));
  await saveStore(store);
  const current = [store.logo, store.coverImage];
  await releaseImages(previous.filter((url) => url && !current.includes(url)));
};

const loadManaged = async (id: Types.ObjectId | string) => {
  const store = await Store.findById(id).populate("manager", "name email").lean();
  if (!store) throw AppError.notFound("Store not found");
  return toManagedStore(store);
};

// ---------------------------------------------------------------- admin

export const createStore = async (input: CreateStoreInput) => {
  const { manager, ...fields } = input;
  const store = new Store({
    ...fields,
    slug: await uniqueSlug(Store, input.name, { fallback: "store" }),
  });
  if (manager) {
    store.manager = await resolveAssignableManager(manager);
  }
  await saveStore(store);
  return loadManaged(store._id);
};

export const updateStore = async (id: string, input: UpdateStoreInput) => {
  const store = await Store.findById(id);
  if (!store) throw AppError.notFound("Store not found");

  const { manager, name, ...fields } = input;

  if (name !== undefined && name !== store.name) {
    store.name = name;
    store.slug = await uniqueSlug(Store, name, { fallback: "store", excludeId: id });
  }
  if (manager === null) {
    store.manager = undefined;
  } else if (manager !== undefined) {
    store.manager = await resolveAssignableManager(manager, id);
  }
  await applyStoreFields(store, fields);
  return loadManaged(store._id);
};

export const listStoresForAdmin = async (query: ListStoresQuery) => {
  const filter: Record<string, unknown> = {};
  if (query.status) filter.status = query.status;
  if (query.city) filter.city = containsInsensitive(query.city);
  if (query.search) {
    const pattern = containsInsensitive(query.search);
    filter.$or = [{ name: pattern }, { city: pattern }, { address: pattern }];
  }

  const [stores, total] = await Promise.all([
    Store.find(filter)
      .populate("manager", "name email")
      .sort({ createdAt: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Store.countDocuments(filter),
  ]);

  return {
    stores: stores.map(toManagedStore),
    meta: paginationMeta(query.page, query.limit, total),
  };
};

export const getStoreForAdmin = (id: string) => loadManaged(id);

/** Active Store Managers, flagged with whether they already run a store (for assignment UIs). */
export const listAssignableManagers = async () => {
  const [managers, assigned] = await Promise.all([
    User.find({ role: "manager", status: "active" })
      .select("name email")
      .sort({ name: 1 })
      .limit(500)
      .lean(),
    Store.find({ manager: { $type: "objectId" } })
      .select("manager name")
      .lean(),
  ]);
  const storeByManager = new Map(assigned.map((s) => [String(s.manager), s]));
  return managers.map((manager) => {
    const store = storeByManager.get(String(manager._id));
    return {
      id: String(manager._id),
      name: manager.name,
      email: manager.email,
      store: store ? { id: String(store._id), name: store.name } : null,
    };
  });
};

// ---------------------------------------------------------------- public

export const listPublicStores = async (query: Omit<ListStoresQuery, "status">) => {
  const filter: Record<string, unknown> = { status: "active" };
  if (query.city) filter.city = containsInsensitive(query.city);
  if (query.search) {
    const pattern = containsInsensitive(query.search);
    filter.$or = [{ name: pattern }, { city: pattern }];
  }

  const [stores, total] = await Promise.all([
    Store.find(filter)
      .select(PUBLIC_FIELDS)
      .sort({ name: 1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    Store.countDocuments(filter),
  ]);

  return {
    stores: stores.map(toPublicStore),
    meta: paginationMeta(query.page, query.limit, total),
  };
};

export const getPublicStore = async (id: string) => {
  const store = await Store.findOne({ _id: id, status: "active" }).select(PUBLIC_FIELDS).lean();
  if (!store) throw AppError.notFound("Store not found");
  return toPublicStore(store);
};

/** Ids of stores whose products may be shown publicly. */
export const activeStoreIds = () => Store.find({ status: "active" }).distinct("_id");

// ---------------------------------------------------------------- manager

/**
 * The store assigned to this manager, looked up from the authenticated user id only.
 * A store id sent by the browser is never trusted for ownership.
 */
export const findManagerStore = async (managerUserId: string) => {
  const store = await Store.findOne({ manager: managerUserId }).select("_id name status").lean();
  if (!store) {
    throw AppError.forbidden("No store is assigned to your account yet. Contact an administrator.");
  }
  return store;
};

/** Like `findManagerStore`, but also requires the store to be active (for any change). */
export const findActiveManagerStore = async (managerUserId: string) => {
  const store = await findManagerStore(managerUserId);
  if (store.status !== "active") {
    throw AppError.forbidden("Your store is inactive. Contact an administrator.");
  }
  return store;
};

export const getOwnStore = async (managerUserId: string) => {
  const store = await findManagerStore(managerUserId);
  return loadManaged(store._id);
};

export const updateOwnStore = async (managerUserId: string, input: ManagerUpdateStoreInput) => {
  const own = await findActiveManagerStore(managerUserId);
  const store = await Store.findById(own._id);
  if (!store) throw AppError.notFound("Store not found");
  assertStoreMayUse(input.logo === store.logo ? [] : [input.logo], String(store._id), "logo");
  assertStoreMayUse(
    input.coverImage === store.coverImage ? [] : [input.coverImage],
    String(store._id),
    "coverImage",
  );
  await applyStoreFields(store, input);
  return loadManaged(store._id);
};
