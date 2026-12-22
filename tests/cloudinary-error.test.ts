import { describe, expect, it } from "vitest";
import {
  describeCloudinaryError,
  sanitizeCloudinaryMessage,
} from "../src/app/modules/upload/cloudinaryError";

const CLOUD = "acme-cloud";
const KEY = "123456789012345";
const SECRET = "Sup3rSecretValue_abcdefXYZ";
const CREDS = [SECRET, KEY, CLOUD];

const leaks = (text: string) =>
  [CLOUD, KEY, SECRET].filter((value) => text.toLowerCase().includes(value.toLowerCase()));

describe("Cloudinary error logging", () => {
  it("keeps the status, error name and reason of a 403", () => {
    const summary = describeCloudinaryError(
      { http_code: 403, name: "Error", message: "Upload of this media type is not allowed" },
      CREDS,
    );
    expect(summary).toEqual({
      httpCode: 403,
      name: "Error",
      message: "Upload of this media type is not allowed",
    });
  });

  it("removes the API key, cloud name and secret wherever they appear", () => {
    const message = sanitizeCloudinaryMessage(
      `Unknown API key ${KEY} for cloud ${CLOUD.toUpperCase()}; secret ${SECRET} rejected`,
      CREDS,
    );
    expect(leaks(message)).toEqual([]);
    expect(message).toContain("Unknown API key");
  });

  it("removes signatures and the string that was signed", () => {
    const message = sanitizeCloudinaryMessage(
      "Invalid Signature 3f2a9c0b7e1d4a6f8b0c2e4d6f8a0b1c2d3e4f5a. String to sign - 'folder=greenbasket/stores/abc&timestamp=1766400000'.",
      CREDS,
    );
    expect(message).toMatch(/^Invalid Signature \[redacted\]\. String to sign - \[redacted\]/);
    expect(message).not.toMatch(/folder=|timestamp=|3f2a9c0b/);
  });

  it("removes URLs (signed or not) and key=value credentials", () => {
    const message = sanitizeCloudinaryMessage(
      `Access denied for https://api.cloudinary.com/v1_1/${CLOUD}/image/upload?signature=abc&api_key=${KEY} api_secret=${SECRET} token: xyz`,
      CREDS,
    );
    expect(leaks(message)).toEqual([]);
    expect(message).not.toMatch(/https?:|signature=abc|xyz/);
    expect(message).toContain("Access denied for [url]");
  });

  it("removes unknown long tokens and digit runs even without known credentials", () => {
    const message = sanitizeCloudinaryMessage(
      "Key 987654321098765 with token AbCdEfGhIjKlMnOpQrStUvWxYz012345 is restricted",
    );
    expect(message).toBe("Key [number] with token [redacted] is restricted");
  });

  it("caps the message length and copes with odd error shapes", () => {
    expect(sanitizeCloudinaryMessage("x ".repeat(500)).length).toBeLessThanOrEqual(201);
    expect(describeCloudinaryError(undefined)).toEqual({
      httpCode: null,
      name: "Error",
      message: "no message",
    });
    expect(describeCloudinaryError({ http_code: "403", name: "<script>", message: 42 })).toEqual({
      httpCode: 403,
      name: "Error",
      message: "no message",
    });
  });
});
