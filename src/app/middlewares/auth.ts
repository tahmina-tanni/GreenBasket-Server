import { NextFunction, Request, Response } from "express";
import { AppError } from "../errors/AppError";
import { readAccessToken, verifyAccessToken } from "../modules/auth/token.service";
import { findActiveSession } from "../modules/session/session.service";
import { UserRole } from "../modules/user/user.constant";
import { User } from "../modules/user/user.model";

/**
 * Requires a valid access token whose session is still active and whose user is active.
 * The role is always read from the database, never trusted from the token.
 */
export const authenticate = async (req: Request, _res: Response, next: NextFunction) => {
  const token = readAccessToken(req);
  if (!token) {
    throw AppError.unauthorized();
  }

  const payload = verifyAccessToken(token);

  const [user, session] = await Promise.all([
    User.findById(payload.sub).select("name email role status").lean(),
    findActiveSession(payload.sid, payload.sub),
  ]);

  if (!user || !session) {
    throw new AppError(401, "Your session has ended. Please sign in again.", "SESSION_ENDED");
  }
  if (user.status !== "active") {
    throw new AppError(
      403,
      "Your account has been deactivated. Please contact support.",
      "ACCOUNT_INACTIVE",
    );
  }

  req.user = { id: String(user._id), email: user.email, name: user.name, role: user.role };
  req.sessionId = payload.sid;
  next();
};

/** Must run after `authenticate`. */
export const authorize =
  (...allowedRoles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw AppError.unauthorized();
    }
    if (!allowedRoles.includes(req.user.role)) {
      throw AppError.forbidden();
    }
    next();
  };

/** Returns the authenticated user or throws; for use inside controllers behind `authenticate`. */
export const requireUser = (req: Request) => {
  if (!req.user) {
    throw AppError.unauthorized();
  }
  return req.user;
};
