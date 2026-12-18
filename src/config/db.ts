import mongoose from "mongoose";
import { env } from "./env";

// Drop filter keys that are not in the schema. Operator injection from request input is
// blocked earlier by the `sanitizeInput` middleware and the Zod request schemas.
mongoose.set("strictQuery", true);

export const connectDB = async (uri: string = env.MONGODB_URI): Promise<void> => {
  if (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2) {
    return;
  }

  const connection = await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 15000,
  });
  // Log only the host name; the connection string contains credentials.
  console.log(`MongoDB connected: ${connection.connection.host}`);
};

export const disconnectDB = async (): Promise<void> => {
  if (mongoose.connection.readyState === 0) {
    return;
  }

  await mongoose.disconnect();
  console.log("MongoDB disconnected.");
};

export const getDBStatus = (): "connected" | "connecting" | "disconnected" | "disconnecting" => {
  const states: Record<number, "disconnected" | "connected" | "connecting" | "disconnecting"> = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };

  return states[mongoose.connection.readyState] ?? "disconnected";
};

export const isDBConnected = (): boolean => mongoose.connection.readyState === 1;
