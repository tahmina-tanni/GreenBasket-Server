import { describe, expect, it } from "vitest";
import { AppError } from "../src/app/errors/AppError";
import { verifyGoogleIdToken } from "../src/app/modules/auth/google.service";

describe("verifyGoogleIdToken (real google-auth-library)", () => {
  it("rejects a token that is not a Google-signed JWT", async () => {
    await expect(verifyGoogleIdToken("not-a-real-google-id-token")).rejects.toMatchObject({
      statusCode: 401,
      code: "GOOGLE_TOKEN_INVALID",
    });
  });

  it("throws AppError instances", async () => {
    await expect(verifyGoogleIdToken("a.b.c")).rejects.toBeInstanceOf(AppError);
  });
});
