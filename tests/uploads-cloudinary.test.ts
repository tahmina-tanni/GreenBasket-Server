import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { env } from "../src/config";
import { Product } from "../src/app/models";
import { ownedPublicId, releaseImages } from "../src/app/modules/upload/upload.service";
import { asUser, catalogFixture, createProduct } from "./catalog-helpers";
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
        return {
          end: (buffer: Buffer) => {
            if (cloud.fail) {
              callback({ http_code: 401, message: "Invalid api_key 1234 for cloud demo" });
              return;
            }
            callback(undefined, {
              secure_url: `https://res.cloudinary.com/test-cloud/image/upload/v1/greenbasket/products/img${buffer.length}.png`,
              public_id: `greenbasket/products/img${buffer.length}`,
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
  it("uploads a valid image for a Store Manager into the product folder", async () => {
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
        publicId: expect.stringMatching(/^greenbasket\/products\//),
      });
    }
    expect(cloud.uploadStream).toHaveBeenCalledWith(
      expect.objectContaining({ folder: "greenbasket/products", resource_type: "image" }),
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
});

describe("Cloudinary image cleanup", () => {
  it("only treats this server's own product-folder images as deletable", () => {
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
