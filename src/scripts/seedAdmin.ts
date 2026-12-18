/**
 * Creates the platform administrator account. Admins cannot self-register.
 *
 *   ADMIN_NAME="..." ADMIN_EMAIL="..." ADMIN_PASSWORD="..." npm run seed:admin
 *
 * The values can also be placed in .env. They are read once and never printed.
 */
import { z } from "zod";
import { configureDNS, connectDB, disconnectDB } from "../config";
import { User } from "../app/models";
import { emailSchema, nameSchema, passwordSchema } from "../app/modules/user/user.validation";

const adminInput = z.object({
  ADMIN_NAME: nameSchema.default("GreenBasket Admin"),
  ADMIN_EMAIL: emailSchema,
  ADMIN_PASSWORD: passwordSchema,
});

const run = async (): Promise<void> => {
  const parsed = adminInput.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid admin seed input: ${issues.join("; ")}`);
  }
  const { ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD } = parsed.data;

  configureDNS();
  await connectDB();

  const existing = await User.findOne({ email: ADMIN_EMAIL });
  if (existing) {
    if (existing.role !== "admin") {
      throw new Error("A non-admin account already uses ADMIN_EMAIL. Choose a different email.");
    }
    console.log("Admin account already exists. Nothing to do.");
    return;
  }

  await User.create({
    name: ADMIN_NAME,
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
    role: "admin",
    status: "active",
    authProviders: ["credentials"],
  });
  console.log("Admin account created.");
};

run()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Admin seed failed.");
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
