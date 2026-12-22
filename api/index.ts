import type { IncomingMessage, ServerResponse } from "node:http";
import { createApp } from "../src/app";
import { configureDNS, connectDB } from "../src/config";

/**
 * Vercel serverless entry. Locally and on long-lived hosts `src/server.ts` is used instead.
 * One app and one MongoDB connection are reused while the function instance stays warm.
 */
configureDNS();
const app = createApp();
let connecting: Promise<void> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  connecting ??= connectDB().catch(() => {
    connecting = null; // retry on the next request
    console.error("MongoDB connection failed.");
  });
  await connecting;
  // Without a database, `requireDatabase` answers 503 and /api/v1/health reports the state.
  app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
