import { describe, expect, it } from "vitest";
import { asUser, catalogFixture } from "./catalog-helpers";
import { api, signUpAndLogin } from "./helpers";

/** In the test environment Cloudinary credentials are unset, like the real .env today. */
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64),
]);

describe("Image upload without Cloudinary credentials", () => {
  it("reports the integration as unavailable instead of faking an upload", async () => {
    const { admin, manager } = await catalogFixture();
    for (const cookies of [admin.cookies, manager.cookies]) {
      const res = await api()
        .post("/api/v1/uploads/image")
        .set(asUser(cookies))
        .attach("image", PNG, { filename: "apple.png", contentType: "image/png" });
      expect(res.status).toBe(503);
      expect(res.body).toMatchObject({ success: false, code: "UPLOADS_NOT_CONFIGURED" });
      expect(res.body.message).toMatch(/not configured/i);
      expect(res.body).not.toHaveProperty("data");
    }
  });

  it("requires an Admin or Store Manager session", async () => {
    const guest = await api()
      .post("/api/v1/uploads/image")
      .attach("image", PNG, { filename: "a.png", contentType: "image/png" });
    expect(guest.status).toBe(401);

    const customer = await signUpAndLogin();
    const res = await api()
      .post("/api/v1/uploads/image")
      .set(asUser(customer.cookies))
      .attach("image", PNG, { filename: "a.png", contentType: "image/png" });
    expect(res.status).toBe(403);
  });
});
