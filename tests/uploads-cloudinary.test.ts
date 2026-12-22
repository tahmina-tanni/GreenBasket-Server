import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../src/config";
import { Category, Order, Product, Store } from "../src/app/models";
import { ownedPublicId } from "../src/app/modules/upload/image.asset";
import { releaseImages } from "../src/app/modules/upload/upload.service";
import {
  asUser,
  catalogFixture,
  createManagerWithStore,
  createProduct,
  productPayload,
} from "./catalog-helpers";
import { api, createUserAndLogin } from "./helpers";

/**
 * The Cloudinary SDK is mocked: these tests cover our validation, ownership and cleanup
 * logic, not Cloudinary itself. No network request is made and no real credential is used.
 */
const cloud = vi.hoisted(() => ({
  uploadStream: vi.fn(),
  destroy: vi.fn(),
  config: vi.fn(),
  fail: false,
  failure: undefined as Record<string, unknown> | undefined,
}));

vi.mock("cloudinary", () => ({
  v2: {
    config: cloud.config,
    uploader: {
      destroy: cloud.destroy,
      upload_stream: (
        options: Record<string, unknown>,
        callback: (error?: unknown, result?: Record<string, unknown>) => void,
      ) => {
        cloud.uploadStream(options);
        const folder = String(options.folder);
        return {
          end: (buffer: Buffer) => {
            if (cloud.fail) {
              callback(
                cloud.failure ?? { http_code: 401, message: "Invalid api_key 1234 for cloud demo" },
              );
              return;
            }
            callback(undefined, {
              secure_url: `https://res.cloudinary.com/test-cloud/image/upload/v1/${folder}/img${buffer.length}.png`,
              public_id: `${folder}/img${buffer.length}`,
              width: 800,
              height: 600,
              format: "png",
              bytes: buffer.length,
            });
          },
        };
      },
    },
  },
}));

const mutableEnv = env as unknown as Record<string, string | undefined>;
const saved: Record<string, string | undefined> = {};
const CREDENTIALS = {
  CLOUDINARY_CLOUD_NAME: "test-cloud",
  CLOUDINARY_API_KEY: "test-key",
  CLOUDINARY_API_SECRET: "test-secret-value",
};

beforeAll(() => {
  for (const [key, value] of Object.entries(CREDENTIALS)) {
    saved[key] = mutableEnv[key];
    mutableEnv[key] = value;
  }
});
afterAll(() => {
  Object.assign(mutableEnv, saved);
});
beforeEach(() => {
  cloud.uploadStream.mockClear();
  cloud.destroy.mockClear();
  cloud.destroy.mockResolvedValue({ result: "ok" });
  cloud.fail = false;
  cloud.failure = undefined;
});

const png = (size = 64) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(size),
  ]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const webp = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.alloc(4),
  Buffer.from("WEBP"),
  Buffer.alloc(64),
]);

const owned = (name: string) =>
  `https://res.cloudinary.com/test-cloud/image/upload/v17/greenbasket/products/${name}.jpg`;

describe("Image upload with Cloudinary configured (mocked SDK)", () => {
  it("uploads a valid image for a Store Manager into their store's folder", async () => {
    const { manager } = await catalogFixture();
    for (const [file, name, type] of [
      [png(), "a.png", "image/png"],
      [jpeg, "b.jpg", "image/jpeg"],
      [webp, "c.webp", "image/webp"],
    ] as const) {
      const res = await api()
        .post("/api/v1/uploads/image")
        .set(asUser(manager.cookies))
        .attach("image", file, { filename: name, contentType: type });
      expect(res.status).toBe(201);
      expect(res.body.data.image).toMatchObject({
        url: expect.stringMatching(/^https:\/\/res\.cloudinary\.com\/test-cloud\//),
        publicId: expect.stringContaining(`greenbasket/stores/${manager.store.id}/`),
      });
    }
    expect(cloud.uploadStream).toHaveBeenCalledWith(
      expect.objectContaining({
        folder: `greenbasket/stores/${manager.store.id}`,
        resource_type: "image",
      }),
    );
    // The secret never appears in a response.
    expect(cloud.config).toHaveBeenCalled();
  });

  it("rejects files whose bytes are not an image, even with an image MIME type", async () => {
    const { manager } = await catalogFixture();
    const res = await api()
      .post("/api/v1/uploads/image")
      .set(asUser(manager.cookies))
      .attach("image", Buffer.from("<svg onload=alert(1)>".padEnd(64, " ")), {
        filename: "evil.png",
        contentType: "image/png",
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not a valid/i);
    expect(cloud.uploadStream).not.toHaveBeenCalled();
  });

  it("rejects disallowed MIME types, oversized files, missing and extra files", async () => {
    const { manager } = await catalogFixture();
    const send = () => api().post("/api/v1/uploads/image").set(asUser(manager.cookies));

    const svg = await send().attach("image", Buffer.from("<svg/>"), {
      filename: "a.svg",
      contentType: "image/svg+xml",
    });
    expect(svg.status).toBe(400);

    const big = await send().attach("image", png(5 * 1024 * 1024 + 1), {
      filename: "big.png",
      contentType: "image/png",
    });
    expect(big.status).toBe(400);
    expect(big.body.message).toMatch(/5 MB/);

    const none = await send().field("note", "hello");
    expect(none.status).toBe(400);

    const wrongField = await send().attach("photo", png(), {
      filename: "a.png",
      contentType: "image/png",
    });
    expect(wrongField.status).toBe(400);

    expect(cloud.uploadStream).not.toHaveBeenCalled();
  });

  it("requires a manager to have an active store", async () => {
    const lonely = await createUserAndLogin("manager");
    const res = await api()
      .post("/api/v1/uploads/image")
      .set(asUser(lonely.cookies))
      .attach("image", png(), { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBe(403);
  });

  it("hides provider error details from the client", async () => {
    const { admin } = await catalogFixture();
    cloud.fail = true;
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await api()
      .post("/api/v1/uploads/image")
      .set(asUser(admin.cookies))
      .attach("image", png(), { filename: "a.png", contentType: "image/png" });
    spy.mockRestore();
    expect(res.status).toBe(502);
    expect(JSON.stringify(res.body)).not.toMatch(/api_key|1234|demo/);
  });

  it("logs Cloudinary's status and reason without credentials, signatures or URLs", async () => {
    const { admin } = await catalogFixture();
    cloud.fail = true;
    cloud.failure = {
      http_code: 403,
      name: "Error",
      message: `Upload denied for API key ${CREDENTIALS.CLOUDINARY_API_KEY} on ${CREDENTIALS.CLOUDINARY_CLOUD_NAME} (secret ${CREDENTIALS.CLOUDINARY_API_SECRET}) https://api.cloudinary.com/v1_1/${CREDENTIALS.CLOUDINARY_CLOUD_NAME}/image/upload?signature=0123456789abcdef0123`,
    };
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await api()
      .post("/api/v1/uploads/image")
      .set(asUser(admin.cookies))
      .attach("image", png(), { filename: "a.png", contentType: "image/png" });
    const logged = spy.mock.calls.map((call) => call.join(" ")).join("\n");
    spy.mockRestore();

    expect(res.status).toBe(502);
    expect(res.body.message).toBe("Image upload failed. Please try again.");
    expect(logged).toContain(
      "[upload] Cloudinary upload failed: 403 Error: Upload denied for API key [redacted]",
    );
    for (const value of Object.values(CREDENTIALS)) expect(logged).not.toContain(value);
    expect(logged).not.toMatch(/https?:|signature=0123|0123456789abcdef/);
    expect(JSON.stringify(res.body)).not.toMatch(/denied|test-key|test-cloud/);
  });
});

describe("Cloudinary image cleanup", () => {
  it("only treats images in this server's own folders as deletable", () => {
    expect(ownedPublicId(owned("apple"))).toBe("greenbasket/products/apple");
    expect(
      ownedPublicId(
        "https://res.cloudinary.com/other-cloud/image/upload/greenbasket/products/a.jpg",
      ),
    ).toBeNull();
    expect(
      ownedPublicId("https://res.cloudinary.com/test-cloud/image/upload/v1/avatars/a.jpg"),
    ).toBeNull();
    expect(ownedPublicId("https://images.example.com/greenbasket/products/a.jpg")).toBeNull();
  });

  it("deletes replaced images, but never foreign or still-used ones", async () => {
    const { category, manager } = await catalogFixture();
    const shared = owned("shared");
    const product = await createProduct(manager.cookies, category.id, {
      images: [owned("old"), shared, "https://images.example.com/foreign.jpg"],
    });
    await createProduct(manager.cookies, category.id, { name: "Other", images: [shared] });

    const res = await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies))
      .send({ images: [owned("new")] });
    expect(res.status).toBe(200);

    expect(cloud.destroy).toHaveBeenCalledTimes(1);
    expect(cloud.destroy).toHaveBeenCalledWith("greenbasket/products/old", {
      resource_type: "image",
    });
  });

  it("deletes a product's images when the product is deleted", async () => {
    const { category, manager } = await catalogFixture();
    const product = await createProduct(manager.cookies, category.id, {
      images: [owned("a"), owned("b")],
    });
    const res = await api()
      .delete(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies));
    expect(res.status).toBe(200);
    expect(cloud.destroy.mock.calls.map((call) => call[0]).sort()).toEqual([
      "greenbasket/products/a",
      "greenbasket/products/b",
    ]);
  });

  it("never fails the request when Cloudinary cleanup fails", async () => {
    const { category, manager } = await catalogFixture();
    cloud.destroy.mockRejectedValue(new Error("network down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const product = await createProduct(manager.cookies, category.id, { images: [owned("x")] });
    const res = await api()
      .delete(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies));
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(await Product.countDocuments()).toBe(0);
  });

  it("skips cleanup for URLs it does not own", async () => {
    expect(await releaseImages(["https://images.example.com/a.jpg"])).toEqual([]);
    expect(cloud.destroy).not.toHaveBeenCalled();
  });
});

const CLOUD = "https://res.cloudinary.com/test-cloud/image/upload/v17";
const storeImage = (storeId: string, name: string) =>
  `${CLOUD}/greenbasket/stores/${storeId}/${name}.jpg`;
const platformImage = (name: string) => `${CLOUD}/greenbasket/platform/${name}.jpg`;
const destroyed = () => cloud.destroy.mock.calls.map((call) => call[0] as string);

const discard = (cookies: Record<string, string>, url: string) =>
  api().post("/api/v1/uploads/discard").set(asUser(cookies)).send({ url });

describe("Image ownership and stored public ids", () => {
  it("uploads administrator images into the platform folder", async () => {
    const { admin } = await catalogFixture();
    const res = await api()
      .post("/api/v1/uploads/image")
      .set(asUser(admin.cookies))
      .attach("image", png(), { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBe(201);
    expect(res.body.data.image.publicId).toMatch(/^greenbasket\/platform\//);
  });

  it("saves the URL and public id of uploaded product images, derived on the server", async () => {
    const { category, manager } = await catalogFixture();
    const own = storeImage(manager.store.id, "apple");
    const product = await createProduct(manager.cookies, category.id, {
      images: [own, "https://images.example.com/external.jpg"],
    });

    const assetsOf = async () =>
      (await Product.findById(product.id).lean())?.imageAssets.map((a) => ({ ...a }));
    expect(await assetsOf()).toEqual([
      { url: own, publicId: `greenbasket/stores/${manager.store.id}/apple` },
    ]);

    const replacement = storeImage(manager.store.id, "pear");
    await api()
      .patch(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies))
      .send({ images: [replacement] });
    expect(await assetsOf()).toEqual([
      { url: replacement, publicId: `greenbasket/stores/${manager.store.id}/pear` },
    ]);

    // A public id supplied by the client is rejected outright.
    const forged = await api()
      .post("/api/v1/manager/products")
      .set(asUser(manager.cookies))
      .send(productPayload(category.id, { imageAssets: [{ url: own, publicId: "x" }] }));
    expect(forged.status).toBe(400);
  });

  it("refuses images uploaded by another store or by an administrator", async () => {
    const { admin, category, manager } = await catalogFixture();
    const rival = await createManagerWithStore(admin.cookies, { name: "Rival Store" });
    const product = await createProduct(manager.cookies, category.id);
    for (const url of [storeImage(rival.store.id, "theirs"), platformImage("banner")]) {
      const created = await api()
        .post("/api/v1/manager/products")
        .set(asUser(manager.cookies))
        .send(productPayload(category.id, { images: [url] }));
      const updated = await api()
        .patch(`/api/v1/manager/products/${product.id}`)
        .set(asUser(manager.cookies))
        .send({ images: [url] });
      const logo = await api()
        .patch("/api/v1/manager/store")
        .set(asUser(manager.cookies))
        .send({ logo: url });
      expect([created.status, updated.status, logo.status]).toEqual([400, 400, 400]);
    }
    expect(cloud.destroy).not.toHaveBeenCalled();
  });

  it("stores and cleans up category and store images", async () => {
    const { admin, category, manager } = await catalogFixture();
    const patchCategory = (image: string | null) =>
      api()
        .patch(`/api/v1/admin/categories/${category.id}`)
        .set(asUser(admin.cookies))
        .send({ image });
    const publicId = async () => (await Category.findById(category.id).lean())?.imagePublicId;

    expect((await patchCategory(platformImage("one"))).status).toBe(200);
    expect(await publicId()).toBe("greenbasket/platform/one");
    expect((await patchCategory(null)).status).toBe(200);
    expect(await publicId()).toBeFalsy();
    expect(destroyed()).toEqual(["greenbasket/platform/one"]);

    cloud.destroy.mockClear();
    for (const name of ["logo1", "logo2"]) {
      const res = await api()
        .patch("/api/v1/manager/store")
        .set(asUser(manager.cookies))
        .send({ logo: storeImage(manager.store.id, name) });
      expect(res.status).toBe(200);
    }
    const folder = `greenbasket/stores/${manager.store.id}`;
    expect((await Store.findById(manager.store.id).lean())?.logoPublicId).toBe(`${folder}/logo2`);
    expect(destroyed()).toEqual([`${folder}/logo1`]);
  });

  it("keeps images that past orders still show", async () => {
    const { category, manager } = await catalogFixture();
    const url = storeImage(manager.store.id, "ordered");
    const product = await createProduct(manager.cookies, category.id, { images: [url] });
    await Order.create({
      customer: manager.user.id,
      store: manager.store.id,
      items: [
        {
          product: product.id,
          name: "Organic Bananas",
          image: url,
          unit: "dozen",
          unitQuantity: 1,
          price: 120,
          unitPrice: 120,
          quantity: 1,
          lineTotal: 120,
        },
      ],
      deliveryInfo: { customerName: "Ann", contactNumber: "01700000000", address: "Dhaka" },
      subtotal: 120,
      total: 120,
      paymentMethod: "cod",
    });
    const res = await api()
      .delete(`/api/v1/manager/products/${product.id}`)
      .set(asUser(manager.cookies));
    expect(res.status).toBe(200);
    expect(cloud.destroy).not.toHaveBeenCalled();
  });
});

describe("Discarding unsaved uploads", () => {
  it("deletes an unused image of the manager's own store only", async () => {
    const { admin, manager } = await catalogFixture();
    const rival = await createManagerWithStore(admin.cookies, { name: "Rival Store" });
    const own = storeImage(manager.store.id, "draft");

    expect((await discard(rival.cookies, own)).status).toBe(404);
    expect((await discard(manager.cookies, platformImage("banner"))).status).toBe(404);
    expect((await discard(manager.cookies, owned("legacy"))).status).toBe(404);
    expect((await discard(manager.cookies, "https://images.example.com/a.jpg")).status).toBe(404);
    expect(cloud.destroy).not.toHaveBeenCalled();

    expect((await discard(manager.cookies, own)).status).toBe(200);
    expect(destroyed()).toEqual([`greenbasket/stores/${manager.store.id}/draft`]);
  });

  it("refuses to delete an image that is in use, and reports provider failures", async () => {
    const { admin, category, manager } = await catalogFixture();
    const used = storeImage(manager.store.id, "used");
    await createProduct(manager.cookies, category.id, { images: [used] });
    const inUse = await discard(manager.cookies, used);
    expect([inUse.status, inUse.body.code]).toEqual([409, "IMAGE_IN_USE"]);

    cloud.destroy.mockRejectedValue(new Error("secret detail"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = await discard(admin.cookies, platformImage("draft"));
    spy.mockRestore();
    expect(failed.status).toBe(502);
    expect(JSON.stringify(failed.body)).not.toContain("secret detail");
  });

  it("requires an Admin or Store Manager", async () => {
    const customer = await createUserAndLogin("customer");
    expect((await discard(customer.cookies, platformImage("x"))).status).toBe(403);
    const anonymous = await api()
      .post("/api/v1/uploads/discard")
      .send({ url: platformImage("x") });
    expect(anonymous.status).toBe(401);
  });
});
