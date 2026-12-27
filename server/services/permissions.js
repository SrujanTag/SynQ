import { pool } from "../db.js";

export const VALID_LANGUAGES = new Set(["cpp", "python", "javascript", "java"]);
export const VALID_ROLES = new Set(["editor", "viewer"]);
export const VALID_DEFAULT_ROLES = new Set(["none", "editor", "viewer"]);

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value) {
  return typeof value === "string" && UUID_RE.test(value);
}

export async function getRoomWithRole(roomId, userId = null) {
  if (!isValidUuid(roomId)) return null;

  const { rows } = await pool.query(
    `SELECT id, name, language, owner_id, default_role, host_folder_name, created_at, updated_at
     FROM rooms
     WHERE id = $1`,
    [roomId]
  );

  const room = rows[0];
  if (!room) return null;

  const isOwner = userId !== null && room.owner_id !== null && Number(room.owner_id) === Number(userId);
  if (isOwner) {
    return { room, role: "editor", isOwner: true };
  }

  if (userId !== null) {
    const memberResult = await pool.query(
      "SELECT role FROM room_members WHERE room_id = $1 AND user_id = $2",
      [roomId, userId]
    );
    if (memberResult.rows[0]) {
      return { room, role: memberResult.rows[0].role, isOwner: false };
    }
  }

  return { room, role: room.default_role, isOwner: false };
}

export async function getRoomMembers(roomId) {
  if (!isValidUuid(roomId)) return [];
  const { rows } = await pool.query(
    `SELECT rm.user_id, u.username, u.email, rm.role, rm.created_at
     FROM room_members rm
     JOIN users u ON u.id = rm.user_id
     WHERE rm.room_id = $1
     ORDER BY rm.created_at ASC`,
    [roomId]
  );
  return rows;
}
