/**
 * Builds every index declared in the Mongoose schemas and drops indexes that are no
 * longer declared. Run after deploying schema/index changes: `npm run db:sync-indexes`.
 */
import mongoose from "mongoose";
import { configureDNS, connectDB, disconnectDB } from "../config";
import "../app/models";

const run = async (): Promise<void> => {
  configureDNS();
  await connectDB();

  for (const name of mongoose.modelNames()) {
    const model = mongoose.model(name);
    const dropped = await model.syncIndexes();
    const indexes = await model.listIndexes();
    console.log(
      `${name}: ${indexes.length} indexes${dropped.length ? ` (dropped: ${dropped.join(", ")})` : ""}`,
    );
  }
};

run()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Index sync failed.");
    process.exitCode = 1;
  })
  .finally(() => disconnectDB());
