import mongoose from "mongoose";

export const STRIPE_TEST_DB_NAME = "greenbasket_stripe_test";

/** Exact match only: anything else, including the real `greenbasket` database, aborts. */
export const assertStripeTestDatabase = (name: string | undefined): void => {
  if (name !== STRIPE_TEST_DB_NAME) {
    throw new Error(
      `Refusing to continue: connected database is "${name ?? "unknown"}", expected "${STRIPE_TEST_DB_NAME}".`,
    );
  }
};

/**
 * Connects to the isolated Stripe verification database. Automatic collection/index creation is
 * off until the database name has been verified, so nothing is written before the check.
 */
export const connectStripeTestDB = async (uri: string): Promise<void> => {
  await mongoose.connect(uri, {
    dbName: STRIPE_TEST_DB_NAME,
    autoCreate: false,
    autoIndex: false,
    serverSelectionTimeoutMS: 15000,
  });
  try {
    assertStripeTestDatabase(mongoose.connection.db?.databaseName);
  } catch (error) {
    await mongoose.disconnect();
    throw error;
  }
  await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).createIndexes()));
  console.log(`Verified database: ${STRIPE_TEST_DB_NAME}`);
};
