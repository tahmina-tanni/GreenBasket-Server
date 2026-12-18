import { AppError } from "../../errors/AppError";
import { User, UserDocument } from "./user.model";
import { UpdateProfileInput } from "./user.validation";

export const getUserById = async (userId: string): Promise<UserDocument> => {
  const user = await User.findById(userId);
  if (!user) {
    throw AppError.notFound("User not found");
  }
  return user;
};

/** Updates the caller's own profile. Email, role and status cannot be changed here. */
export const updateOwnProfile = async (
  userId: string,
  input: UpdateProfileInput,
): Promise<UserDocument> => {
  const $set: Record<string, string> = {};
  const $unset: Record<string, ""> = {};

  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (value === "") {
      $unset[key] = "";
    } else {
      $set[key] = value;
    }
  }

  const user = await User.findByIdAndUpdate(
    userId,
    {
      ...(Object.keys($set).length ? { $set } : {}),
      ...(Object.keys($unset).length ? { $unset } : {}),
    },
    { returnDocument: "after", runValidators: true },
  );
  if (!user) {
    throw AppError.notFound("User not found");
  }
  return user;
};
