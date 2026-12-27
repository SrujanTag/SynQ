import { Router } from "express";
import { pool } from "../db.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import {
  VALID_LANGUAGES,
  VALID_ROLES,
  getRoomMembers,
  getRoomWithRole,
  isValidUuid,
} from "../services/permissions.js";

export function createRoomsRouter(wsHooks = null) {
  const router = Router();

  // List rooms created by signed-in user (handy for Home page recent rooms)
  router.get("/", requireAuth, async (req, res, next) => {
    try {
      const { rows } = await pool.query(
        `SELECT id, name, language, owner_id, default_role, created_at, updated_at
         FROM rooms
         WHERE owner_id = $1
         ORDER BY updated_at DESC
         LIMIT 20`,
        [req.user.id]
      );
      return res.status(200).json({ rooms: rows });
    } catch (err) {
      return next(err);
    }
  });

  // Create room (guest or authenticated)
  router.post("/", optionalAuth, async (req, res, next) => {
    try {
      const name = String(req.body?.name || "Untitled Room").trim().slice(0, 100);
      const language = String(req.body?.language || "cpp").trim().toLowerCase();
      const requestedRole = req.body?.default_role
        ? String(req.body.default_role).trim().toLowerCase()
        : "editor";

      if (!name) {
        return res.status(400).json({ error: "Room name is required" });
      }
      if (!VALID_LANGUAGES.has(language)) {
        return res.status(400).json({
          error: "Unsupported language. Choose cpp, python, javascript, or java.",
        });
      }
      if (!VALID_ROLES.has(requestedRole)) {
        return res.status(400).json({ error: "default_role must be editor or viewer" });
      }
      if (!req.user && requestedRole === "viewer") {
        return res.status(400).json({
          error: "Sign in to create a read-only viewer room so you retain owner access",
        });
      }

      const ownerId = req.user ? req.user.id : null;
      const defaultRole = ownerId ? requestedRole : "editor";

      const { rows } = await pool.query(
        `INSERT INTO rooms (name, language, owner_id, default_role)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, language, owner_id, default_role, created_at, updated_at`,
        [name, language, ownerId, defaultRole]
      );

      const room = rows[0];
      return res.status(201).json({
        room,
        role: "editor",
        isOwner: Boolean(ownerId),
      });
    } catch (err) {
      return next(err);
    }
  });

  // Fetch room metadata + effective role
  router.get("/:id", optionalAuth, async (req, res, next) => {
    try {
      const roomId = req.params.id;
      const access = await getRoomWithRole(roomId, req.user?.id ?? null);
      if (!access) {
        return res.status(404).json({ error: "Room not found" });
      }
      const members = access.isOwner ? await getRoomMembers(roomId) : [];
      return res.status(200).json({
        room: access.room,
        role: access.role,
        isOwner: access.isOwner,
        members,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Owner-only room update (name / default_role)
  router.patch("/:id", requireAuth, async (req, res, next) => {
    try {
      const roomId = req.params.id;
      const access = await getRoomWithRole(roomId, req.user.id);
      if (!access) {
        return res.status(404).json({ error: "Room not found" });
      }
      if (!access.isOwner) {
        return res.status(403).json({ error: "Only the room owner can change room settings" });
      }

      const updates = [];
      const values = [];
      let defaultRoleChanged = false;

      if (req.body?.name !== undefined) {
        const name = String(req.body.name).trim().slice(0, 100);
        if (!name) {
          return res.status(400).json({ error: "Room name cannot be empty" });
        }
        values.push(name);
        updates.push(`name = $${values.length}`);
      }

      if (req.body?.default_role !== undefined) {
        const role = String(req.body.default_role).trim().toLowerCase();
        if (!VALID_ROLES.has(role)) {
          return res.status(400).json({ error: "default_role must be editor or viewer" });
        }
        if (role !== access.room.default_role) {
          defaultRoleChanged = true;
        }
        values.push(role);
        updates.push(`default_role = $${values.length}`);
      }

      if (updates.length === 0) {
        return res.status(200).json({ room: access.room });
      }

      values.push(roomId);
      const { rows } = await pool.query(
        `UPDATE rooms
         SET ${updates.join(", ")}, updated_at = CURRENT_TIMESTAMP
         WHERE id = $${values.length}
         RETURNING id, name, language, owner_id, default_role, created_at, updated_at`,
        values
      );

      if (defaultRoleChanged) {
        wsHooks?.notifyRoleChange?.(roomId);
      }

      return res.status(200).json({ room: rows[0] });
    } catch (err) {
      return next(err);
    }
  });

  // Owner-only per-user role assignment
  router.post("/:id/members", requireAuth, async (req, res, next) => {
    try {
      const roomId = req.params.id;
      const access = await getRoomWithRole(roomId, req.user.id);
      if (!access) {
        return res.status(404).json({ error: "Room not found" });
      }
      if (!access.isOwner) {
        return res.status(403).json({ error: "Only the room owner can manage member roles" });
      }

      const identifier = String(req.body?.identifier || "").trim().toLowerCase();
      const role = String(req.body?.role || "").trim().toLowerCase();
      if (!identifier) {
        return res.status(400).json({ error: "Username or email is required" });
      }
      if (!VALID_ROLES.has(role)) {
        return res.status(400).json({ error: "Role must be editor or viewer" });
      }

      const userResult = await pool.query(
        `SELECT id, username, email
         FROM users
         WHERE LOWER(username) = $1 OR LOWER(email) = $1
         LIMIT 1`,
        [identifier]
      );
      const target = userResult.rows[0];
      if (!target) {
        return res.status(404).json({ error: "User not found" });
      }
      if (target.id === req.user.id) {
        return res.status(400).json({ error: "Room owner already has full editor access" });
      }

      await pool.query(
        `INSERT INTO room_members (room_id, user_id, role)
         VALUES ($1, $2, $3)
         ON CONFLICT (room_id, user_id)
         DO UPDATE SET role = EXCLUDED.role`,
        [roomId, target.id, role]
      );

      wsHooks?.notifyRoleChange?.(roomId, target.id);

      const members = await getRoomMembers(roomId);
      return res.status(200).json({
        member: { user_id: target.id, username: target.username, email: target.email, role },
        members,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
