import type { IncomingMessage, ServerResponse } from "node:http";
import mongoose from "mongoose";
import { createApp } from "../src/app";
import { configureDNS, connectDB } from "../src/config";

/**
 * Vercel serverless entry. Locally and on long-lived hosts `src/server.ts` is used instead.
 * One app and one MongoDB connection are reused while the function instance stays warm.
 */
configureDNS();
const app = createApp();
const CONNECT_WAIT_MS = 15_000;

/**
 * A warm instance can resume with its connection still (re)connecting, so every request waits
 * until MongoDB is really open instead of only the first one.
 */
const ensureDatabase = async (): Promise<void> => {
  const connection = mongoose.connection;
  if (connection.readyState === 1) return;
  const ready =
    connection.readyState === 2 ? connection.asPromise().then(() => undefined) : connectDB();
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("MongoDB connection timed out")), CONNECT_WAIT_MS);
  });
  try {
    await Promise.race([ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    await ensureDatabase();
  } catch {
    // Without a database, `requireDatabase` answers 503 and /api/v1/health reports the state.
    console.error("MongoDB connection failed.");
  }
  app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
