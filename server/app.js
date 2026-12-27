import express from "express";
import cors from "cors";
import { checkDbHealth } from "./db.js";
import authRouter from "./routes/auth.js";
import { createRoomsRouter } from "./routes/rooms.js";
import { createExecuteRouter } from "./routes/execute.js";

export function createApp(deps = {}) {
  const app = express();
  app.set("trust proxy", 1);

  const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes("*")) {
          callback(null, true);
        } else {
          callback(null, false);
        }
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: "256kb" }));

  app.get("/api/health", async (_req, res) => {
    try {
      const healthy = await checkDbHealth();
      if (!healthy) {
        return res.status(503).json({ status: "error", db: "disconnected" });
      }
      return res.status(200).json({ status: "ok", db: "connected" });
    } catch (err) {
      return res.status(503).json({ status: "error", db: "disconnected" });
    }
  });

  app.use("/api/auth", authRouter);
  app.use("/api/rooms", createRoomsRouter(deps.wsHooks || null));
  app.use(
    "/api/execute",
    createExecuteRouter({
      executor: deps.executor,
      rateLimitMax: deps.rateLimitMax,
    })
  );

  app.use((err, _req, res, _next) => {
    if (err?.type === "entity.too.large") {
      return res.status(413).json({ error: "Payload too large" });
    }
    if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
      return res.status(400).json({ error: "Invalid JSON body" });
    }
    console.error("Unhandled Express error:", err);
    return res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
