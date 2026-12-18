import { HydratedDocument, Schema, Types, model } from "mongoose";

/**
 * One login session (one device/browser). The refresh token is rotated on every refresh;
 * only the SHA-256 hash of the current refresh token is stored.
 */
export interface ISession {
  user: Types.ObjectId;
  refreshTokenHash: string;
  /** Hash of the token replaced by the last rotation (for the concurrent-refresh grace window). */
  previousRefreshTokenHash?: string;
  rotatedAt?: Date;
  userAgent?: string;
  expiresAt: Date;
  lastUsedAt: Date;
  revokedAt?: Date;
  revokedReason?:
    "logout" | "logout_all" | "password_change" | "reuse_detected" | "account_inactive";
  createdAt: Date;
  updatedAt: Date;
}

export type SessionDocument = HydratedDocument<ISession>;

const sessionSchema = new Schema<ISession>(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    refreshTokenHash: { type: String, required: true },
    previousRefreshTokenHash: { type: String, select: false },
    rotatedAt: { type: Date },
    userAgent: { type: String, maxlength: 300 },
    expiresAt: { type: Date, required: true },
    lastUsedAt: { type: Date, required: true, default: () => new Date() },
    revokedAt: { type: Date },
    revokedReason: {
      type: String,
      enum: ["logout", "logout_all", "password_change", "reuse_detected", "account_inactive"],
    },
  },
  { timestamps: true },
);

sessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
sessionSchema.index({ user: 1, revokedAt: 1 });
// MongoDB removes sessions automatically once the refresh token has expired.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = model<ISession>("Session", sessionSchema);
