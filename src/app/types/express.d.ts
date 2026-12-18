import type { UserRole } from "../modules/user/user.constant";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

declare global {
  namespace Express {
    interface Request {
      /** Set by the `authenticate` middleware. */
      user?: AuthUser;
      /** Session id of the current access token. Set by the `authenticate` middleware. */
      sessionId?: string;
      /** Parsed and validated query/params. Set by the `validateRequest` middleware. */
      validated?: {
        query?: unknown;
        params?: unknown;
      };
    }
  }
}
