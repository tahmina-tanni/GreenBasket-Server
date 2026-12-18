import { Request, Response } from "express";
import { requireUser } from "../../middlewares/auth";
import { AppError } from "../../errors/AppError";
import { sendResponse } from "../../utils/sendResponse";
import { revokeAllUserSessions, revokeSession, rotateSession } from "../session/session.service";
import { User } from "../user/user.model";
import * as authService from "./auth.service";
import {
  clearAuthCookies,
  readAccessToken,
  readRefreshToken,
  setAuthCookies,
  verifyAccessToken,
  verifyRefreshToken,
} from "./token.service";

const userAgentOf = (req: Request) => req.get("user-agent") ?? undefined;

export const register = async (req: Request, res: Response) => {
  const user = await authService.registerUser(req.body);
  sendResponse(res, {
    statusCode: 201,
    message: "Registration successful. Please sign in.",
    data: { user },
  });
};

export const login = async (req: Request, res: Response) => {
  const { user, tokens } = await authService.loginWithCredentials(req.body, userAgentOf(req));
  setAuthCookies(res, tokens.accessToken, tokens.refreshToken);
  sendResponse(res, { message: "Signed in successfully", data: { user } });
};

export const googleLogin = async (req: Request, res: Response) => {
  const { user, tokens, isNewUser } = await authService.loginWithGoogle(req.body, userAgentOf(req));
  setAuthCookies(res, tokens.accessToken, tokens.refreshToken);
  sendResponse(res, {
    statusCode: isNewUser ? 201 : 200,
    message: isNewUser ? "Account created with Google" : "Signed in with Google",
    data: { user, isNewUser },
  });
};

export const refresh = async (req: Request, res: Response) => {
  // Any failure clears both cookies, so a stale access cookie cannot outlive the session.
  try {
    const refreshToken = readRefreshToken(req);
    if (!refreshToken) {
      throw AppError.unauthorized("No active session");
    }
    const {
      user,
      accessToken,
      refreshToken: nextRefreshToken,
    } = await rotateSession(refreshToken, userAgentOf(req));
    setAuthCookies(res, accessToken, nextRefreshToken);
    sendResponse(res, { message: "Session refreshed", data: { user } });
  } catch (error) {
    clearAuthCookies(res);
    throw error;
  }
};

/** Always succeeds: ends the current session if it can be identified and clears the cookies. */
export const logout = async (req: Request, res: Response) => {
  let sessionId: string | undefined;
  try {
    const refreshToken = readRefreshToken(req);
    const accessToken = readAccessToken(req);
    if (refreshToken) {
      sessionId = verifyRefreshToken(refreshToken, true).sid;
    } else if (accessToken) {
      sessionId = verifyAccessToken(accessToken, true).sid;
    }
  } catch {
    // A tampered token identifies no session; the cookies are still cleared below.
  }

  if (sessionId) {
    await revokeSession(sessionId, "logout");
  }
  clearAuthCookies(res);
  sendResponse(res, { message: "Signed out successfully" });
};

export const logoutAll = async (req: Request, res: Response) => {
  const authUser = requireUser(req);
  const revoked = await revokeAllUserSessions(authUser.id, "logout_all");
  clearAuthCookies(res);
  sendResponse(res, { message: "Signed out from all devices", data: { revokedSessions: revoked } });
};

export const me = async (req: Request, res: Response) => {
  const authUser = requireUser(req);
  const user = await User.findById(authUser.id);
  if (!user) {
    throw AppError.unauthorized();
  }
  sendResponse(res, { message: "Current user", data: { user } });
};

export const forgotPassword = async (req: Request, res: Response) => {
  await authService.requestPasswordReset(req.body.email);
  sendResponse(res, {
    message: "If an account exists for this email, a password reset link has been sent.",
  });
};

export const resetPassword = async (req: Request, res: Response) => {
  await authService.resetPassword(req.body);
  clearAuthCookies(res);
  sendResponse(res, { message: "Password updated. Please sign in with your new password." });
};

export const changePassword = async (req: Request, res: Response) => {
  const authUser = requireUser(req);
  await authService.changePassword(authUser.id, req.sessionId, req.body);
  sendResponse(res, { message: "Password changed. Other devices have been signed out." });
};
