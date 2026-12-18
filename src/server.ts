import { createApp } from "./app";
import { configureDNS, connectDB, disconnectDB, env } from "./config";

const bootstrap = async (): Promise<void> => {
  configureDNS();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    console.log(`GreenBasket server listening on port ${env.PORT}`);
  });

  let isShuttingDown = false;

  const shutdown = async (signal: string, exitCode: number): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    console.log(`${signal} received. Shutting down gracefully...`);

    server.close(async (error?: Error) => {
      if (error) {
        console.error("HTTP server close error.", error);
        process.exitCode = 1;
      }

      try {
        await disconnectDB();
      } catch (dbError) {
        console.error("Error while disconnecting MongoDB.", dbError);
        process.exitCode = 1;
      }

      if (process.exitCode === undefined) {
        process.exitCode = exitCode;
      }

      console.log("Shutdown complete.");
    });
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT", 0);
  });

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM", 0);
  });

  try {
    await connectDB();
  } catch (error) {
    console.error("MongoDB connection failed. API is running but database is unavailable.", error);
  }
};

void bootstrap().catch((error) => {
  console.error("Failed to start GreenBasket server.", error);
  process.exitCode = 1;
});
