import { beforeEach, describe, expect, it, vi } from "vitest";
import { User } from "../src/app/models";
import { api, cookieHeader, signUpAndLogin } from "./helpers";

/** SMTP is replaced by a capture so the emailed link can be followed. */
const sendMailMock = vi.hoisted(() => vi.fn());
vi.mock("../src/app/utils/mailer", () => ({
  isMailerConfigured: () => true,
  sendMail: sendMailMock,
}));

const tokenFromLastMail = (): string => {
  const mail = sendMailMock.mock.calls.at(-1)?.[0] as { text: string };
  const match = /reset-password\?token=([a-f0-9]{64})/.exec(mail.text);
  if (!match) throw new Error("No reset link in email");
  return match[1];
};

describe("password reset", () => {
  beforeEach(() => sendMailMock.mockReset());

  it("emails a link, resets the password once and signs out all sessions", async () => {
    const { payload, cookies } = await signUpAndLogin();

    const forgot = await api().post("/api/v1/auth/forgot-password").send({ email: payload.email });
    expect(forgot.status).toBe(200);
    expect(sendMailMock).toHaveBeenCalledTimes(1);
    expect(sendMailMock.mock.calls[0][0].to).toBe(payload.email);

    const token = tokenFromLastMail();
    const stored = await User.findOne({ email: payload.email })
      .select("+passwordResetTokenHash")
      .lean();
    // Only a hash of the token is stored.
    expect(stored?.passwordResetTokenHash).toBeDefined();
    expect(stored?.passwordResetTokenHash).not.toBe(token);

    const reset = await api()
      .post("/api/v1/auth/reset-password")
      .send({ token, password: "Brandnew1" });
    expect(reset.status).toBe(200);

    expect((await api().get("/api/v1/auth/me").set("Cookie", cookieHeader(cookies))).status).toBe(
      401,
    );
    expect(
      (await api().post("/api/v1/auth/login").send({ email: payload.email, password: "Brandnew1" }))
        .status,
    ).toBe(200);

    // The link is single-use.
    const again = await api()
      .post("/api/v1/auth/reset-password")
      .send({ token, password: "Another1x" });
    expect(again.status).toBe(400);
  });

  it("answers identically for unknown emails and sends nothing", async () => {
    const res = await api()
      .post("/api/v1/auth/forgot-password")
      .send({ email: "ghost@example.com" });
    expect(res.status).toBe(200);
    expect(sendMailMock).not.toHaveBeenCalled();
  });

  it("rejects expired tokens", async () => {
    const { payload } = await signUpAndLogin();
    await api().post("/api/v1/auth/forgot-password").send({ email: payload.email }).expect(200);
    const token = tokenFromLastMail();
    await User.updateOne(
      { email: payload.email },
      { passwordResetExpiresAt: new Date(Date.now() - 1000) },
    );

    const res = await api()
      .post("/api/v1/auth/reset-password")
      .send({ token, password: "Brandnew1" });
    expect(res.status).toBe(400);
  });

  it("enforces the password rules on reset", async () => {
    const res = await api()
      .post("/api/v1/auth/reset-password")
      .send({ token: "a".repeat(64), password: "weak" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("VALIDATION_ERROR");
  });
});
