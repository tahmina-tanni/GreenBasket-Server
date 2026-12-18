import { Types } from "mongoose";
import { AppError } from "../../errors/AppError";
import {
  hashToken,
  refreshTokenTtlMs,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from "../auth/token.service";
import { User, UserDocument } from "../user/user.model";
import { ISession, Session } from "./session.model";

/**
 * When two tabs refresh at the same moment, the slower one presents the token that was
 * rotated a moment ago. Within this window that is treated as benign instead of as theft.
 */
const ROTATION_GRACE_MS = 30 * 1000;

export interface IssuedTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
}

type RevokeReason = NonNullable<ISession["revokedReason"]>;

const truncateUserAgent = (userAgent?: string) => userAgent?.slice(0, 300);

const issueTokens = (user: UserDocument, sessionId: string) => ({
  accessToken: signAccessToken({ sub: user.id, sid: sessionId, role: user.role }),
  refreshToken: signRefreshToken({ sub: user.id, sid: sessionId }),
});

export const createSession = async (
  user: UserDocument,
  userAgent?: string,
): Promise<IssuedTokens> => {
  const session = new Session({
    user: user._id,
    userAgent: truncateUserAgent(userAgent),
    expiresAt: new Date(Date.now() + refreshTokenTtlMs),
    lastUsedAt: new Date(),
  });
  const tokens = issueTokens(user, session.id);
  session.refreshTokenHash = hashToken(tokens.refreshToken);
  await session.save();
  return { ...tokens, sessionId: session.id };
};

export const revokeSession = async (sessionId: string, reason: RevokeReason): Promise<void> => {
  if (!Types.ObjectId.isValid(sessionId)) {
    return;
  }
  await Session.updateOne(
    { _id: sessionId, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
};

export const revokeAllUserSessions = async (
  userId: string | Types.ObjectId,
  reason: RevokeReason,
  exceptSessionId?: string,
): Promise<number> => {
  const filter: Record<string, unknown> = { user: userId, revokedAt: { $exists: false } };
  if (exceptSessionId) {
    filter._id = { $ne: exceptSessionId };
  }
  const result = await Session.updateMany(filter, {
    $set: { revokedAt: new Date(), revokedReason: reason },
  });
  return result.modifiedCount;
};

/** Returns the active (not revoked, not expired) session, or null. */
export const findActiveSession = async (sessionId: string, userId: string) => {
  if (!Types.ObjectId.isValid(sessionId)) {
    return null;
  }
  return Session.findOne({
    _id: sessionId,
    user: userId,
    revokedAt: { $exists: false },
    expiresAt: { $gt: new Date() },
  }).lean();
};

/**
 * Validates a refresh token and rotates it. Presenting an already-rotated token outside the
 * grace window is treated as token theft: every session of that user is revoked.
 */
export const rotateSession = async (
  refreshToken: string,
  userAgent?: string,
): Promise<IssuedTokens & { user: UserDocument }> => {
  const payload = verifyRefreshToken(refreshToken);
  const sessionExpired = AppError.unauthorized("Session expired. Please sign in again.");

  const session = await Session.findById(payload.sid).select("+previousRefreshTokenHash");
  if (
    !session ||
    String(session.user) !== payload.sub ||
    session.revokedAt ||
    session.expiresAt <= new Date()
  ) {
    throw sessionExpired;
  }

  const presentedHash = hashToken(refreshToken);
  if (presentedHash !== session.refreshTokenHash) {
    const isRecentRotation =
      presentedHash === session.previousRefreshTokenHash &&
      session.rotatedAt !== undefined &&
      Date.now() - session.rotatedAt.getTime() < ROTATION_GRACE_MS;

    if (!isRecentRotation) {
      await revokeAllUserSessions(payload.sub, "reuse_detected");
      throw sessionExpired;
    }
  }

  const user = await User.findById(payload.sub);
  if (!user) {
    await revokeSession(session.id, "logout");
    throw sessionExpired;
  }
  if (user.status !== "active") {
    await revokeSession(session.id, "account_inactive");
    throw new AppError(
      403,
      "Your account has been deactivated. Please contact support.",
      "ACCOUNT_INACTIVE",
    );
  }

  const tokens = issueTokens(user, session.id);
  session.previousRefreshTokenHash = session.refreshTokenHash;
  session.refreshTokenHash = hashToken(tokens.refreshToken);
  session.rotatedAt = new Date();
  session.lastUsedAt = new Date();
  session.expiresAt = new Date(Date.now() + refreshTokenTtlMs);
  if (userAgent) {
    session.userAgent = truncateUserAgent(userAgent);
  }
  await session.save();

  return { ...tokens, sessionId: session.id, user };
};
