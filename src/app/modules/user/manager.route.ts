import { Request, Response, Router } from "express";
import { z } from "zod";
import { AppError } from "../../errors/AppError";
import { validateRequest } from "../../middlewares/validateRequest";
import {
  IdParam,
  containsInsensitive,
  idParamSchema,
  paginationMeta,
  paginationQuery,
} from "../../utils/query";
import { sendResponse } from "../../utils/sendResponse";
import { revokeAllUserSessions } from "../session/session.service";
import { Store } from "../store/store.model";
import { USER_STATUSES } from "./user.constant";
import { User } from "./user.model";

const listManagersQuerySchema = z
  .object({
    ...paginationQuery,
    search: z.string().trim().max(100).optional(),
    status: z.enum(USER_STATUSES).optional(),
  })
  .strict();
const updateStatusSchema = z.object({ status: z.enum(USER_STATUSES) }).strict();

const MANAGER_FIELDS = "name email status lastLoginAt createdAt";

const listManagers = async (req: Request, res: Response) => {
  const query = req.validated?.query as z.infer<typeof listManagersQuerySchema>;
  const filter: Record<string, unknown> = { role: "manager" };
  if (query.status) filter.status = query.status;
  if (query.search) {
    const pattern = containsInsensitive(query.search);
    filter.$or = [{ name: pattern }, { email: pattern }];
  }

  const [managers, total] = await Promise.all([
    User.find(filter)
      .select(MANAGER_FIELDS)
      .sort({ createdAt: -1, _id: -1 })
      .skip((query.page - 1) * query.limit)
      .limit(query.limit)
      .lean(),
    User.countDocuments(filter),
  ]);
  const stores = await Store.find({ manager: { $in: managers.map((m) => m._id) } })
    .select("manager name status")
    .lean();
  const storeByManager = new Map(stores.map((store) => [String(store.manager), store]));

  sendResponse(res, {
    message: "Store managers retrieved successfully",
    data: {
      managers: managers.map((manager) => {
        const store = storeByManager.get(String(manager._id));
        return {
          id: String(manager._id),
          name: manager.name,
          email: manager.email,
          status: manager.status,
          lastLoginAt: manager.lastLoginAt ?? null,
          createdAt: manager.createdAt,
          store: store ? { id: String(store._id), name: store.name, status: store.status } : null,
        };
      }),
    },
    meta: paginationMeta(query.page, query.limit, total),
  });
};

/** Only Store Manager accounts can be changed here; customers and admins answer 404. */
const updateManagerStatus = async (req: Request, res: Response) => {
  const { id } = req.validated?.params as IdParam;
  const { status } = req.body as z.infer<typeof updateStatusSchema>;

  const manager = await User.findOneAndUpdate(
    { _id: id, role: "manager" },
    { $set: { status } },
    { returnDocument: "after" },
  )
    .select(MANAGER_FIELDS)
    .lean();
  if (!manager) throw AppError.notFound("Store manager not found");
  // A deactivated manager is signed out everywhere immediately.
  if (status === "inactive") await revokeAllUserSessions(manager._id, "account_inactive");

  sendResponse(res, {
    message: status === "active" ? "Store manager activated" : "Store manager deactivated",
    data: { manager: { id: String(manager._id), name: manager.name, status: manager.status } },
  });
};

/** Mounted at /api/v1/admin/managers; the admin router already requires an admin session. */
export const adminManagerRouter = Router();
adminManagerRouter.get("/", validateRequest({ query: listManagersQuerySchema }), listManagers);
adminManagerRouter.patch(
  "/:id/status",
  validateRequest({ params: idParamSchema, body: updateStatusSchema }),
  updateManagerStatus,
);
