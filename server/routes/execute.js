import { Router } from "express";
import { optionalAuth } from "../middleware/auth.js";
import { VALID_LANGUAGES, getRoomWithRole } from "../services/permissions.js";
import { executeRemoteCode } from "../services/executor.js";

const MAX_CODE_BYTES = 64 * 1024;
const WINDOW_MS = 60_000;

export function createExecuteRouter({
  executor = executeRemoteCode,
  rateLimitMax = 20,
} = {}) {
  const router = Router();
  const buckets = new Map();

  function checkRateLimit(ip) {
    const now = Date.now();
    if (buckets.size > 500) {
      for (const [key, val] of buckets.entries()) {
        if (now - val.windowStart >= WINDOW_MS) {
          buckets.delete(key);
        }
      }
    }
    const record = buckets.get(ip);
    if (!record || now - record.windowStart >= WINDOW_MS) {
      buckets.set(ip, { windowStart: now, count: 1 });
      return true;
    }
    if (record.count >= rateLimitMax) {
      return false;
    }
    record.count += 1;
    return true;
  }

  router.post("/", optionalAuth, async (req, res, next) => {
    try {
      const roomId = req.body?.roomId;
      const language = String(req.body?.language || "").trim().toLowerCase();
      const code = typeof req.body?.code === "string" ? req.body.code : "";
      const stdin = typeof req.body?.stdin === "string" ? req.body.stdin : "";

      if (!roomId) {
        return res.status(400).json({ error: "roomId is required" });
      }

      const access = await getRoomWithRole(roomId, req.user?.id ?? null);
      if (!access) {
        return res.status(404).json({ error: "Room not found" });
      }
      if (access.role !== "editor") {
        return res.status(403).json({ error: "Viewers cannot execute code in this room" });
      }

      if (!VALID_LANGUAGES.has(language)) {
        return res.status(400).json({
          error: "Unsupported language. Choose cpp, python, javascript, or java.",
        });
      }
      if (!code.trim()) {
        return res.status(400).json({ error: "Source code cannot be empty" });
      }
      if (Buffer.byteLength(code, "utf8") > MAX_CODE_BYTES) {
        return res.status(413).json({ error: "Source code exceeds 64 KB limit" });
      }

      const ip = req.ip || req.socket?.remoteAddress || "unknown";
      if (!checkRateLimit(ip)) {
        return res.status(429).json({
          error: "Too many code runs. Please wait a minute before trying again.",
        });
      }

      const result = await executor({ language, code, stdin });
      return res.status(200).json(result);
    } catch (err) {
      if (err?.statusCode) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return next(err);
    }
  });

  return router;
}
