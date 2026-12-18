import bcrypt from "bcryptjs";
import { createHash, randomBytes } from "node:crypto";
import { clientUrl, env } from "../../../config";
import { AppError } from "../../errors/AppError";
import { isMailerConfigured, sendMail } from "../../utils/mailer";
import { createSession, IssuedTokens, revokeAllUserSessions } from "../session/session.service";
import { User, UserDocument } from "../user/user.model";
import {
  ChangePasswordInput,
  GoogleLoginInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
} from "./auth.validation";
import { verifyGoogleIdToken } from "./google.service";

const INVALID_CREDENTIALS = "Invalid email or password";
const ACCOUNT_INACTIVE_MESSAGE = "Your account has been deactivated. Please contact support.";

/**
 * A real bcrypt hash compared against when the email is unknown, so a login for a
 * non-existent account takes as long as one with a wrong password.
 */
const TIMING_SAFE_DUMMY_HASH = bcrypt.hashSync(
  "timing-safe-dummy-password",
  env.BCRYPT_SALT_ROUNDS,
);

const assertActive = (user: UserDocument) => {
  if (user.status !== "active") {
    throw new AppError(403, ACCOUNT_INACTIVE_MESSAGE, "ACCOUNT_INACTIVE");
  }
};

const startSession = async (user: UserDocument, userAgent?: string) => {
  const tokens = await createSession(user, userAgent);
  user.lastLoginAt = new Date();
  await user.save();
  return { user, tokens };
};

export const registerUser = async (input: RegisterInput): Promise<UserDocument> => {
  const exists = await User.exists({ email: input.email });
  if (exists) {
    throw AppError.conflict("An account with this email already exists");
  }

  // The unique index still guards against a concurrent registration race (-> 409 in the error handler).
  return User.create({
    name: input.name,
    email: input.email,
    password: input.password,
    photoURL: input.photoURL,
    role: input.role,
    authProviders: ["credentials"],
  });
};

export const loginWithCredentials = async (
  input: LoginInput,
  userAgent?: string,
): Promise<{ user: UserDocument; tokens: IssuedTokens }> => {
  const user = await User.findOne({ email: input.email }).select("+password");

  if (!user?.password) {
    await bcrypt.compare(input.password, TIMING_SAFE_DUMMY_HASH);
    throw AppError.unauthorized(INVALID_CREDENTIALS);
  }

  const matches = await user.comparePassword(input.password);
  if (!matches) {
    throw AppError.unauthorized(INVALID_CREDENTIALS);
  }

  assertActive(user);
  return startSession(user, userAgent);
};

export const loginWithGoogle = async (
  input: GoogleLoginInput,
  userAgent?: string,
): Promise<{ user: UserDocument; tokens: IssuedTokens; isNewUser: boolean }> => {
  const profile = await verifyGoogleIdToken(input.credential);

  let user = await User.findOne({ googleId: profile.googleId });
  let isNewUser = false;

  if (!user) {
    user = await User.findOne({ email: profile.email });
    if (user) {
      // Google has verified ownership of this email, so it is safe to link the accounts.
      user.googleId = profile.googleId;
      if (!user.authProviders.includes("google")) {
        user.authProviders.push("google");
      }
      user.photoURL ??= profile.picture;
    } else {
      isNewUser = true;
      user = new User({
        name: profile.name,
        email: profile.email,
        photoURL: profile.picture,
        role: input.role ?? "customer",
        authProviders: ["google"],
        googleId: profile.googleId,
      });
    }
  }

  assertActive(user);
  const result = await startSession(user, userAgent);
  return { ...result, isNewUser };
};

const hashResetToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Emails a single-use reset link. The response never reveals whether the email exists.
 * Without SMTP settings there is no way to deliver the link, so the request is refused (503)
 * rather than pretending an email was sent.
 */
export const requestPasswordReset = async (email: string): Promise<void> => {
  if (!isMailerConfigured()) {
    throw AppError.serviceUnavailable(
      "Password reset by email is not available yet. Please contact support.",
    );
  }

  const user = await User.findOne({ email });
  if (!user || user.status !== "active") {
    return;
  }

  const token = randomBytes(32).toString("hex");
  user.passwordResetTokenHash = hashResetToken(token);
  user.passwordResetExpiresAt = new Date(
    Date.now() + env.PASSWORD_RESET_EXPIRES_MINUTES * 60 * 1000,
  );
  await user.save();

  const link = `${clientUrl}/reset-password?token=${token}`;
  await sendMail({
    to: user.email,
    subject: "Reset your GreenBasket password",
    text: `Hi ${user.name},\n\nUse this link to reset your GreenBasket password. It expires in ${env.PASSWORD_RESET_EXPIRES_MINUTES} minutes:\n${link}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Hi ${escapeHtml(user.name)},</p><p>Use the link below to reset your GreenBasket password. It expires in ${env.PASSWORD_RESET_EXPIRES_MINUTES} minutes.</p><p><a href="${link}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
  });
};

export const resetPassword = async (input: ResetPasswordInput): Promise<void> => {
  const user = await User.findOne({
    passwordResetTokenHash: hashResetToken(input.token),
    passwordResetExpiresAt: { $gt: new Date() },
  }).select("+passwordResetTokenHash +passwordResetExpiresAt");

  if (!user) {
    throw AppError.badRequest("This reset link is invalid or has expired.");
  }

  user.password = input.password;
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpiresAt = undefined;
  if (!user.authProviders.includes("credentials")) {
    user.authProviders.push("credentials");
  }
  await user.save();
  await revokeAllUserSessions(user._id, "password_change");
};

export const changePassword = async (
  userId: string,
  currentSessionId: string | undefined,
  input: ChangePasswordInput,
): Promise<void> => {
  const user = await User.findById(userId).select("+password");
  if (!user) {
    throw AppError.unauthorized();
  }

  if (user.password) {
    if (!input.currentPassword || !(await user.comparePassword(input.currentPassword))) {
      throw AppError.badRequest("Current password is incorrect", [
        { path: "currentPassword", message: "Current password is incorrect" },
      ]);
    }
    if (await user.comparePassword(input.newPassword)) {
      throw AppError.badRequest("New password must be different from the current password", [
        {
          path: "newPassword",
          message: "New password must be different from the current password",
        },
      ]);
    }
  }

  user.password = input.newPassword;
  if (!user.authProviders.includes("credentials")) {
    user.authProviders.push("credentials");
  }
  await user.save();
  // Sign out every other device; the current one stays signed in.
  await revokeAllUserSessions(user._id, "password_change", currentSessionId);
};

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
