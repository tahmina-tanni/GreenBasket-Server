import bcrypt from "bcryptjs";
import { HydratedDocument, Model, Schema, model } from "mongoose";
import { env } from "../../../config";
import {
  AUTH_PROVIDERS,
  AuthProvider,
  USER_ROLES,
  USER_STATUSES,
  UserRole,
  UserStatus,
} from "./user.constant";

export interface IUser {
  name: string;
  email: string;
  password?: string;
  photoURL?: string;
  phone?: string;
  address?: string;
  role: UserRole;
  status: UserStatus;
  authProviders: AuthProvider[];
  googleId?: string;
  lastLoginAt?: Date;
  passwordChangedAt?: Date;
  passwordResetTokenHash?: string;
  passwordResetExpiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface IUserMethods {
  comparePassword(candidate: string): Promise<boolean>;
}

export type UserModel = Model<IUser, object, IUserMethods>;
export type UserDocument = HydratedDocument<IUser, IUserMethods>;

/** Fields that must never leave the server. */
const PRIVATE_FIELDS = ["password", "passwordResetTokenHash", "passwordResetExpiresAt", "__v"];

const userSchema = new Schema<IUser, UserModel, IUserMethods>(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
      match: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email address"],
    },
    password: { type: String, select: false },
    photoURL: { type: String, trim: true, maxlength: 2048 },
    phone: { type: String, trim: true, maxlength: 20 },
    address: { type: String, trim: true, maxlength: 300 },
    role: { type: String, enum: USER_ROLES, required: true, default: "customer" },
    status: { type: String, enum: USER_STATUSES, required: true, default: "active" },
    authProviders: {
      type: [{ type: String, enum: AUTH_PROVIDERS }],
      default: ["credentials"],
      validate: {
        validator: (value: AuthProvider[]) => value.length > 0,
        message: "At least one auth provider is required",
      },
    },
    googleId: { type: String },
    lastLoginAt: { type: Date },
    passwordChangedAt: { type: Date },
    passwordResetTokenHash: { type: String, select: false },
    passwordResetExpiresAt: { type: Date, select: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        PRIVATE_FIELDS.forEach((field) => delete ret[field]);
        return ret;
      },
    },
  },
);

userSchema.index({ email: 1 }, { unique: true });
userSchema.index(
  { googleId: 1 },
  { unique: true, partialFilterExpression: { googleId: { $type: "string" } } },
);
userSchema.index({ role: 1, status: 1, createdAt: -1 });

userSchema.pre("validate", function () {
  // Only checked on creation: existing documents are usually loaded without the
  // (select: false) password, so its absence there says nothing.
  if (this.isNew && this.authProviders.includes("credentials") && !this.password) {
    this.invalidate("password", "Password is required for credential accounts");
  }
});

userSchema.pre("save", async function () {
  if (!this.isModified("password") || !this.password) {
    return;
  }
  this.password = await bcrypt.hash(this.password, env.BCRYPT_SALT_ROUNDS);
  if (!this.isNew) {
    this.passwordChangedAt = new Date();
  }
});

userSchema.methods.comparePassword = async function (candidate: string): Promise<boolean> {
  if (!this.password) {
    return false;
  }
  return bcrypt.compare(candidate, this.password);
};

export const User = model<IUser, UserModel>("User", userSchema);
