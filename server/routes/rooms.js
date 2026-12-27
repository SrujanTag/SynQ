import { Router } from "express";
import * as Y from "yjs";
import { pool } from "../db.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import {
  VALID_LANGUAGES,
  VALID_ROLES,
  getRoomMembers,
  getRoomWithRole,
  isValidUuid,
} from "../services/permissions.js";
import { buildSeededYjsState } from "../services/starterTemplates.js";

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
      const initialState = req.body?.seedStarter ? buildSeededYjsState(language) : null;

      const { rows } = await pool.query(
        `INSERT INTO rooms (name, language, owner_id, default_role, yjs_state)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, name, language, owner_id, default_role, created_at, updated_at`,
        [name, language, ownerId, defaultRole, initialState]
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

  // List version history snapshots (without raw binary state)
  router.get("/:id/snapshots", optionalAuth, async (req, res, next) => {
    try {
      const roomId = req.params.id;
      const access = await getRoomWithRole(roomId, req.user?.id ?? null);
      if (!access) {
        return res.status(404).json({ error: "Room not found" });
      }
      const { rows } = await pool.query(
        `SELECT id, room_id, label, created_by, created_at
         FROM room_snapshots
         WHERE room_id = $1
         ORDER BY created_at DESC, id DESC
         LIMIT 50`,
        [roomId]
      );
      return res.status(200).json({ snapshots: rows });
    } catch (err) {
      return next(err);
    }
  });

  // Save a named snapshot (editors and owner only)
  router.post("/:id/snapshots", optionalAuth, async (req, res, next) => {
    try {
      const roomId = req.params.id;
      const access = await getRoomWithRole(roomId, req.user?.id ?? null);
      if (!access) {
        return res.status(404).json({ error: "Room not found" });
      }
      if (access.role !== "editor") {
        return res.status(403).json({ error: "Viewers cannot save snapshots" });
      }

      const label =
        String(req.body?.label || "").trim().slice(0, 100) ||
        `Snapshot ${new Date().toLocaleTimeString()}`;
      const createdBy = (
        req.user?.username ||
        String(req.body?.createdBy || "Guest").trim()
      ).slice(0, 50);

      let stateBuffer = null;
      if (wsHooks?.getRoomStateBuffer) {
        stateBuffer = await wsHooks.getRoomStateBuffer(roomId);
      } else {
        const activeDoc = wsHooks?.getActiveDoc?.(roomId);
        if (activeDoc) {
          if (activeDoc.loadPromise) {
            await activeDoc.loadPromise;
          }
          stateBuffer = Buffer.from(Y.encodeStateAsUpdate(activeDoc));
        } else {
          const dbState = await pool.query(
            "SELECT yjs_state FROM rooms WHERE id = $1",
            [roomId]
          );
          if (dbState.rows[0]?.yjs_state) {
            stateBuffer = Buffer.from(dbState.rows[0].yjs_state);
          } else {
            const emptyDoc = new Y.Doc();
            stateBuffer = Buffer.from(Y.encodeStateAsUpdate(emptyDoc));
            emptyDoc.destroy();
          }
        }
      }

      const { rows } = await pool.query(
        `INSERT INTO room_snapshots (room_id, label, created_by, snapshot_state)
         VALUES ($1, $2, $3, $4)
         RETURNING id, room_id, label, created_by, created_at`,
        [roomId, label, createdBy, stateBuffer]
      );

      return res.status(201).json({ snapshot: rows[0] });
    } catch (err) {
      return next(err);
    }
  });

  // Restore snapshot CRDT-safely onto live Y.Doc + DB (editors and owner only)
  router.post("/:id/snapshots/:snapshotId/restore", optionalAuth, async (req, res, next) => {
    try {
      const roomId = req.params.id;
      const snapshotId = Number(req.params.snapshotId);
      if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
        return res.status(404).json({ error: "Snapshot not found" });
      }

      const access = await getRoomWithRole(roomId, req.user?.id ?? null);
      if (!access) {
        return res.status(404).json({ error: "Room not found" });
      }
      if (access.role !== "editor") {
        return res.status(403).json({ error: "Viewers cannot restore snapshots" });
      }

      const { rows } = await pool.query(
        `SELECT id, room_id, label, created_by, snapshot_state, created_at
         FROM room_snapshots
         WHERE id = $1 AND room_id = $2`,
        [snapshotId, roomId]
      );
      const snap = rows[0];
      if (!snap) {
        return res.status(404).json({ error: "Snapshot not found" });
      }

      // Decode snapshot into a temporary Y.Doc to extract exact text cleanly
      const tempDoc = new Y.Doc();
      let restoredText = "";
      try {
        Y.applyUpdate(tempDoc, new Uint8Array(snap.snapshot_state));
        restoredText = tempDoc.getText("monaco").toString();
      } finally {
        tempDoc.destroy();
      }

      if (wsHooks?.restoreRoomText) {
        await wsHooks.restoreRoomText(roomId, restoredText);
      }

      return res.status(200).json({
        restoredText,
        snapshot: {
          id: snap.id,
          room_id: snap.room_id,
          label: snap.label,
          created_by: snap.created_by,
          created_at: snap.created_at,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
