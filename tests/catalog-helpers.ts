import { api, cookieHeader, createUserAndLogin } from "./helpers";

export type Cookies = Record<string, string>;

export const asUser = (cookies: Cookies) => ({ Cookie: cookieHeader(cookies) });

export const PRODUCT_IMAGE = "https://images.example.com/products/fresh-apples.jpg";

export const storePayload = (overrides: Record<string, unknown> = {}) => ({
  name: `Fresh Mart ${Math.random().toString(36).slice(2, 7)}`,
  address: "12 Market Road, Gulshan",
  city: "Dhaka",
  deliveryCharge: 60,
  ...overrides,
});

export const productPayload = (categoryId: string, overrides: Record<string, unknown> = {}) => ({
  category: categoryId,
  name: "Organic Bananas",
  description: "Sweet, naturally ripened organic bananas from local farms.",
  images: [PRODUCT_IMAGE],
  unit: "dozen",
  unitQuantity: 1,
  price: 120,
  stock: 50,
  ...overrides,
});

export const createAdmin = () => createUserAndLogin("admin");

export const createCategory = async (
  admin: Cookies,
  name = `Fruits ${Math.random().toString(36).slice(2, 7)}`,
  overrides: Record<string, unknown> = {},
) => {
  const res = await api()
    .post("/api/v1/admin/categories")
    .set(asUser(admin))
    .send({ name, ...overrides });
  if (res.status !== 201) throw new Error(`Category create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.category as { id: string; slug: string; name: string };
};

/** A Store Manager signed in, with an active store assigned by the admin. */
export const createManagerWithStore = async (
  admin: Cookies,
  storeOverrides: Record<string, unknown> = {},
) => {
  const manager = await createUserAndLogin("manager");
  const res = await api()
    .post("/api/v1/admin/stores")
    .set(asUser(admin))
    .send(storePayload({ manager: manager.user.id, ...storeOverrides }));
  if (res.status !== 201) throw new Error(`Store create failed: ${JSON.stringify(res.body)}`);
  return { ...manager, store: res.body.data.store as { id: string; name: string; slug: string } };
};

export const createProduct = async (
  manager: Cookies,
  categoryId: string,
  overrides: Record<string, unknown> = {},
) => {
  const res = await api()
    .post("/api/v1/manager/products")
    .set(asUser(manager))
    .send(productPayload(categoryId, overrides));
  if (res.status !== 201) throw new Error(`Product create failed: ${JSON.stringify(res.body)}`);
  return res.body.data.product as { id: string; slug: string; images: string[] };
};

/** Admin + one category + one manager with an active store. */
export const catalogFixture = async () => {
  const admin = await createAdmin();
  const category = await createCategory(admin.cookies, "Fresh Fruits");
  const manager = await createManagerWithStore(admin.cookies, { name: "Green Valley Grocers" });
  return { admin, category, manager };
};
