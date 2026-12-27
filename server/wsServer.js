import { WebSocketServer } from "ws";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { pool } from "./db.js";
import { verifyToken } from "./middleware/auth.js";
import {
  VALID_LANGUAGES,
  getRoomWithRole,
  isValidUuid,
} from "./services/permissions.js";

const MESSAGE_SYNC = 0;
const MESSAGE_AWARENESS = 1;
const MESSAGE_RPC = 100;
const SYNC_STEP_1 = 0;
const PING_TIMEOUT_MS = 30_000;
const MAX_TREE_ENTRIES = 2500;
const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MiB

function encodeRpcMessage(payload) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, MESSAGE_RPC);
  encoding.writeVarString(encoder, JSON.stringify(payload));
  return encoding.toUint8Array(encoder);
}

class RoomDoc extends Y.Doc {
  constructor(name, onUpdatePersist) {
    super({ gc: true });
    this.name = name;
    this.conns = new Map(); // ws -> Set<awarenessClientId>
    this.awareness = new awarenessProtocol.Awareness(this);
    this.awareness.setLocalState(null);
    this.loadPromise = null;
    this.isHostSession = false;

    this.awareness.on("update", ({ added, updated, removed }, origin) => {
      const changedClients = added.concat(updated, removed);
      if (origin && this.conns.has(origin)) {
        const controlled = this.conns.get(origin);
        for (const id of added) controlled.add(id);
        for (const id of removed) controlled.delete(id);
      }
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedClients)
      );
      const payload = encoding.toUint8Array(encoder);
      for (const conn of this.conns.keys()) {
        sendMessage(this, conn, payload);
      }
    });

    this.on("update", (update, origin) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MESSAGE_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const payload = encoding.toUint8Array(encoder);
      for (const conn of this.conns.keys()) {
        if (conn !== origin) {
          sendMessage(this, conn, payload);
        }
      }
      if (origin !== "postgres-load" && !this.isHostSession) {
        onUpdatePersist(this.name, this);
      }
    });
  }
}

function sendMessage(doc, conn, payload) {
  if (conn.readyState !== 0 && conn.readyState !== 1) {
    return;
  }
  try {
    conn.send(payload, (err) => {
      if (err) {
        try {
          conn.close();
        } catch {
          // ignore
        }
      }
    });
  } catch {
    try {
      conn.close();
    } catch {
      // ignore
    }
  }
}

export function attachWsServer(httpServer, options = {}) {
  const debounceMs = Number(options.debounceMs ?? 2000);
  const docs = new Map();
  const debounceTimers = new Map();
  const pendingSaves = new Map();
  const pendingUpgrades = new Map();
  const roomSockets = new Map();
  const roomHosts = new Map(); // roomId -> host ws
  const hostOfflineListeners = new Set();
  let closing = false;

  async function saveDocToDb(roomId, ydoc) {
    if (!isValidUuid(roomId) || closing || ydoc.isHostSession) return;
    const state = Buffer.from(Y.encodeStateAsUpdate(ydoc));
    const metaLang = ydoc.getMap("meta").get("language");

    if (typeof metaLang === "string" && VALID_LANGUAGES.has(metaLang)) {
      await pool.query(
        `UPDATE rooms
         SET yjs_state = $1, language = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $3`,
        [state, metaLang, roomId]
      );
    } else {
      await pool.query(
        `UPDATE rooms
         SET yjs_state = $1, updated_at = CURRENT_TIMESTAMP
         WHERE id = $2`,
        [state, roomId]
      );
    }
  }

  function runSerializedSave(roomId, ydoc) {
    const prev = pendingSaves.get(roomId) || Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => saveDocToDb(roomId, ydoc));
    const tracked = next.finally(() => {
      if (pendingSaves.get(roomId) === tracked) {
        pendingSaves.delete(roomId);
      }
    });
    pendingSaves.set(roomId, tracked);
    return tracked;
  }

  function scheduleSave(roomId, ydoc) {
    if (closing || ydoc.isHostSession) return;
    const existing = debounceTimers.get(roomId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      debounceTimers.delete(roomId);
      runSerializedSave(roomId, ydoc).catch((err) => {
        console.error(`Failed debounced save for room ${roomId}:`, err.message);
      });
    }, debounceMs);
    debounceTimers.set(roomId, timer);
  }

  function hasActiveWaiters(roomId) {
    return (pendingUpgrades.get(roomId) || 0) > 0;
  }

  function getOrLoadDoc(roomId) {
    if (docs.has(roomId)) {
      return docs.get(roomId);
    }
    const doc = new RoomDoc(roomId, scheduleSave);
    const prevSave = pendingSaves.get(roomId) || Promise.resolve();

    doc.loadPromise = prevSave
      .catch(() => {})
      .then(async () => {
        const { rows } = await pool.query(
          "SELECT yjs_state, language FROM rooms WHERE id = $1",
          [roomId]
        );
        const row = rows[0];
        if (!row) return;
        if (row.yjs_state) {
          Y.applyUpdate(doc, new Uint8Array(row.yjs_state), "postgres-load");
        }
        const meta = doc.getMap("meta");
        if (!meta.get("language") && row.language) {
          doc.transact(() => {
            meta.set("language", row.language);
          }, "postgres-load");
        }
      })
      .catch((err) => {
        // Evict failed doc so transient DB errors never wedge a room permanently
        if (docs.get(roomId) === doc) {
          docs.delete(roomId);
          try {
            doc.destroy();
          } catch {
            // ignore
          }
        }
        throw err;
      });

    docs.set(roomId, doc);
    return doc;
  }

  async function flushAndUnloadIfEmpty(doc) {
    if (closing) return;
    if (doc.conns.size > 0 || hasActiveWaiters(doc.name)) return;

    const pending = debounceTimers.get(doc.name);
    if (pending) {
      clearTimeout(pending);
      debounceTimers.delete(doc.name);
    }

    try {
      await runSerializedSave(doc.name, doc);
    } catch (err) {
      console.error(`Failed flush save for room ${doc.name}:`, err.message);
    }

    // Re-check after async flush: only remove and destroy if still unused
    if (
      docs.get(doc.name) === doc &&
      doc.conns.size === 0 &&
      !hasActiveWaiters(doc.name)
    ) {
      docs.delete(doc.name);
      doc.destroy();
    }
  }

  function broadcastRpc(roomId, payload) {
    const entries = roomSockets.get(roomId);
    if (!entries) return;
    const encoded = encodeRpcMessage(payload);
    for (const entry of entries) {
      if (entry.ws.readyState === 1) {
        try {
          entry.ws.send(encoded);
        } catch {
          // ignore
        }
      }
    }
  }

  function sendRpcToHost(roomId, payload) {
    const hostWs = roomHosts.get(roomId);
    if (!hostWs || hostWs.readyState !== 1) return false;
    try {
      hostWs.send(encodeRpcMessage(payload));
      return true;
    } catch {
      return false;
    }
  }

  function handleRpcMessage(conn, doc, entry, role, rawJson) {
    let msg;
    try {
      msg = JSON.parse(rawJson);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    const roomId = doc.name;

    if (msg.type === "host:register") {
      if (!entry.isOwner) return;
      doc.isHostSession = true;
      const pending = debounceTimers.get(roomId);
      if (pending) {
        clearTimeout(pending);
        debounceTimers.delete(roomId);
      }
      roomHosts.set(roomId, conn);

      const folderName = String(msg.folderName || "project").trim().slice(0, 255);
      const hostName = String(msg.hostName || "Host").trim().slice(0, 60);
      const tree = msg.tree && typeof msg.tree === "object" ? msg.tree : {};

      pool
        .query(
          "UPDATE rooms SET host_folder_name = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2",
          [folderName, roomId]
        )
        .catch(() => {});

      doc.transact(() => {
        const yTree = doc.getMap("tree");
        yTree.clear();
        let count = 0;
        for (const [relPath, info] of Object.entries(tree)) {
          if (count >= MAX_TREE_ENTRIES) break;
          if (info && (info.type === "file" || info.type === "dir")) {
            yTree.set(relPath, {
              type: info.type,
              ...(typeof info.size === "number" ? { size: info.size } : {}),
            });
            count += 1;
          }
        }
        doc.getMap("files").clear();
        const yMeta = doc.getMap("meta");
        yMeta.set("hostOnline", true);
        yMeta.set("folderName", folderName);
        yMeta.set("hostName", hostName);
      }, "host-register");
      return;
    }

    if (msg.type === "host:tree-sync") {
      if (roomHosts.get(roomId) !== conn) return;
      const tree = msg.tree && typeof msg.tree === "object" ? msg.tree : {};
      doc.transact(() => {
        const yTree = doc.getMap("tree");
        const yFiles = doc.getMap("files");
        for (const existingKey of Array.from(yTree.keys())) {
          if (!Object.prototype.hasOwnProperty.call(tree, existingKey)) {
            yTree.delete(existingKey);
            yFiles.delete(existingKey);
          }
        }
        let count = 0;
        for (const [relPath, info] of Object.entries(tree)) {
          if (count >= MAX_TREE_ENTRIES) break;
          if (info && (info.type === "file" || info.type === "dir")) {
            yTree.set(relPath, {
              type: info.type,
              ...(typeof info.size === "number" ? { size: info.size } : {}),
            });
            count += 1;
          }
        }
      }, "host-tree-sync");
      return;
    }

    if (msg.type === "file:request") {
      if (typeof msg.path !== "string" || !msg.path) return;
      sendRpcToHost(roomId, { type: "file:request", path: msg.path });
      return;
    }

    if (msg.type === "fs:create") {
      if (role !== "editor") return;
      if (typeof msg.path !== "string" || !msg.path) return;
      const entryType = msg.entryType === "dir" ? "dir" : "file";
      sendRpcToHost(roomId, { type: "fs:create", path: msg.path, entryType });
      return;
    }

    if (msg.type === "fs:rename") {
      if (role !== "editor") return;
      if (
        typeof msg.oldPath !== "string" ||
        !msg.oldPath ||
        typeof msg.newPath !== "string" ||
        !msg.newPath
      ) {
        return;
      }
      sendRpcToHost(roomId, {
        type: "fs:rename",
        oldPath: msg.oldPath,
        newPath: msg.newPath,
      });
      return;
    }

    if (msg.type === "fs:delete") {
      if (role !== "editor") return;
      if (typeof msg.path !== "string" || !msg.path) return;
      sendRpcToHost(roomId, { type: "fs:delete", path: msg.path });
      return;
    }

    if (msg.type === "fs:error") {
      if (roomHosts.get(roomId) !== conn) return;
      broadcastRpc(roomId, {
        type: "fs:error",
        path: typeof msg.path === "string" ? msg.path : undefined,
        message: String(msg.message || "Host filesystem error").slice(0, 240),
      });
    }
  }

  function handleIncomingMessage(conn, doc, entry, role, rawMessage) {
    try {
      const bytes =
        rawMessage instanceof Uint8Array
          ? rawMessage
          : new Uint8Array(rawMessage);
      const decoder = decoding.createDecoder(bytes);
      const messageType = decoding.readVarUint(decoder);

      if (messageType === MESSAGE_SYNC) {
        if (role === "viewer") {
          const peekDecoder = decoding.createDecoder(bytes);
          decoding.readVarUint(peekDecoder);
          const syncType = decoding.readVarUint(peekDecoder);
          if (syncType !== SYNC_STEP_1) {
            return;
          }
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MESSAGE_SYNC);
        syncProtocol.readSyncMessage(decoder, encoder, doc, conn);
        if (encoding.length(encoder) > 1) {
          sendMessage(doc, conn, encoding.toUint8Array(encoder));
        }
      } else if (messageType === MESSAGE_AWARENESS) {
        awarenessProtocol.applyAwarenessUpdate(
          doc.awareness,
          decoding.readVarUint8Array(decoder),
          conn
        );
      } else if (messageType === MESSAGE_RPC) {
        const json = decoding.readVarString(decoder);
        handleRpcMessage(conn, doc, entry, role, json);
      }
    } catch (err) {
      console.error("Error processing Yjs WebSocket message:", err.message);
    }
  }

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  httpServer.on("upgrade", async (req, socket, head) => {
    let trackedRoomId = null;
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      const match = url.pathname.match(/^\/ws\/([^/]+)\/?$/);
      if (!match) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      let roomId;
      try {
        roomId = decodeURIComponent(match[1]);
      } catch {
        socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      if (!isValidUuid(roomId)) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      const token = url.searchParams.get("token");
      const user = token ? verifyToken(token) : null;
      const access = await getRoomWithRole(roomId, user?.id ?? null);
      if (!access) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      if (access.role === "none") {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      // Pin room against unload while loading/upgrading
      trackedRoomId = roomId;
      pendingUpgrades.set(roomId, (pendingUpgrades.get(roomId) || 0) + 1);

      const doc = getOrLoadDoc(roomId);
      if (doc.loadPromise) {
        await doc.loadPromise;
      }

      // Re-verify room access after async DB load so mid-upgrade role changes apply
      const freshAccess = await getRoomWithRole(roomId, user?.id ?? null);
      if (!freshAccess || freshAccess.role === "none") {
        const remaining = (pendingUpgrades.get(roomId) || 1) - 1;
        if (remaining <= 0) pendingUpgrades.delete(roomId);
        else pendingUpgrades.set(roomId, remaining);
        trackedRoomId = null;
        const statusLine = !freshAccess
          ? "HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n"
          : "HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n";
        socket.write(statusLine);
        socket.destroy();
        return;
      }

      if (socket.destroyed) {
        const remaining = (pendingUpgrades.get(roomId) || 1) - 1;
        if (remaining <= 0) pendingUpgrades.delete(roomId);
        else pendingUpgrades.set(roomId, remaining);
        trackedRoomId = null;
        return;
      }

      wss.handleUpgrade(req, socket, head, (ws) => {
        ws.binaryType = "arraybuffer";
        doc.conns.set(ws, new Set());

        const remaining = (pendingUpgrades.get(roomId) || 1) - 1;
        if (remaining <= 0) pendingUpgrades.delete(roomId);
        else pendingUpgrades.set(roomId, remaining);
        trackedRoomId = null;

        const entry = {
          ws,
          userId: user?.id ?? null,
          isOwner: freshAccess.isOwner,
        };
        if (!roomSockets.has(roomId)) {
          roomSockets.set(roomId, new Set());
        }
        roomSockets.get(roomId).add(entry);

        let pongReceived = true;
        const pingInterval = setInterval(() => {
          if (!pongReceived) {
            ws.terminate();
            clearInterval(pingInterval);
          } else if (ws.readyState === 1) {
            pongReceived = false;
            try {
              ws.ping();
            } catch {
              ws.terminate();
              clearInterval(pingInterval);
            }
          }
        }, PING_TIMEOUT_MS);

        ws.on("pong", () => {
          pongReceived = true;
        });

        ws.on("message", (data) => {
          handleIncomingMessage(ws, doc, entry, freshAccess.role, data);
        });

        ws.on("close", () => {
          clearInterval(pingInterval);
          const set = roomSockets.get(roomId);
          if (set) {
            set.delete(entry);
            if (set.size === 0) roomSockets.delete(roomId);
          }

          if (roomHosts.get(roomId) === ws) {
            roomHosts.delete(roomId);
            if (!closing) {
              for (const listener of hostOfflineListeners) {
                try {
                  listener(roomId);
                } catch {
                  // ignore
                }
              }
              doc.transact(() => {
                doc.getMap("meta").set("hostOnline", false);
                doc.getMap("tree").clear();
                doc.getMap("files").clear();
              }, "host-offline");
              broadcastRpc(roomId, { type: "host:offline" });
            }
          }

          if (doc.conns.has(ws)) {
            const controlledIds = doc.conns.get(ws);
            doc.conns.delete(ws);
            if (controlledIds.size > 0) {
              awarenessProtocol.removeAwarenessStates(
                doc.awareness,
                Array.from(controlledIds),
                null
              );
            }
            flushAndUnloadIfEmpty(doc);
          }
        });

        // Initial SyncStep1 + existing Awareness states
        const syncEncoder = encoding.createEncoder();
        encoding.writeVarUint(syncEncoder, MESSAGE_SYNC);
        syncProtocol.writeSyncStep1(syncEncoder, doc);
        sendMessage(doc, ws, encoding.toUint8Array(syncEncoder));

        const awarenessStates = doc.awareness.getStates();
        if (awarenessStates.size > 0) {
          const awarenessEncoder = encoding.createEncoder();
          encoding.writeVarUint(awarenessEncoder, MESSAGE_AWARENESS);
          encoding.writeVarUint8Array(
            awarenessEncoder,
            awarenessProtocol.encodeAwarenessUpdate(
              doc.awareness,
              Array.from(awarenessStates.keys())
            )
          );
          sendMessage(doc, ws, encoding.toUint8Array(awarenessEncoder));
        }
      });
    } catch (err) {
      if (trackedRoomId) {
        const remaining = (pendingUpgrades.get(trackedRoomId) || 1) - 1;
        if (remaining <= 0) pendingUpgrades.delete(trackedRoomId);
        else pendingUpgrades.set(trackedRoomId, remaining);
      }
      console.error("WebSocket upgrade error:", err.message);
      if (socket.writable) {
        socket.write("HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\n\r\n");
      }
      socket.destroy();
    }
  });

  function notifyRoleChange(roomId, targetUserId = null) {
    const entries = roomSockets.get(roomId);
    if (!entries) return;
    for (const entry of Array.from(entries)) {
      const shouldClose =
        targetUserId !== null
          ? entry.userId !== null && Number(entry.userId) === Number(targetUserId)
          : !entry.isOwner;
      if (shouldClose && entry.ws.readyState <= 1) {
        entry.ws.close(4001, "role-updated");
      }
    }
  }

  async function getRoomStateBuffer(roomId) {
    if (pendingSaves.has(roomId)) {
      await pendingSaves.get(roomId).catch(() => {});
    }

    const activeDoc = docs.get(roomId);
    if (activeDoc) {
      if (activeDoc.loadPromise) {
        await activeDoc.loadPromise;
      }
      return Buffer.from(Y.encodeStateAsUpdate(activeDoc));
    }

    const { rows } = await pool.query(
      "SELECT yjs_state FROM rooms WHERE id = $1",
      [roomId]
    );
    if (rows[0]?.yjs_state) {
      return Buffer.from(rows[0].yjs_state);
    }

    const emptyDoc = new Y.Doc();
    try {
      return Buffer.from(Y.encodeStateAsUpdate(emptyDoc));
    } finally {
      emptyDoc.destroy();
    }
  }

  async function restoreRoomText(roomId, text) {
    if (pendingSaves.has(roomId)) {
      await pendingSaves.get(roomId).catch(() => {});
    }

    const activeDoc = docs.get(roomId);
    if (activeDoc) {
      if (activeDoc.loadPromise) {
        await activeDoc.loadPromise;
      }
      activeDoc.transact(() => {
        const yText = activeDoc.getText("monaco");
        yText.delete(0, yText.length);
        yText.insert(0, text);
      }, "snapshot-restore");

      const pending = debounceTimers.get(roomId);
      if (pending) {
        clearTimeout(pending);
        debounceTimers.delete(roomId);
      }
      await runSerializedSave(roomId, activeDoc);
      return;
    }

    const tempDoc = new Y.Doc();
    try {
      const { rows } = await pool.query(
        "SELECT yjs_state FROM rooms WHERE id = $1",
        [roomId]
      );
      if (rows[0]?.yjs_state) {
        Y.applyUpdate(tempDoc, new Uint8Array(rows[0].yjs_state));
      }
      tempDoc.transact(() => {
        const yText = tempDoc.getText("monaco");
        yText.delete(0, yText.length);
        yText.insert(0, text);
      });
      await runSerializedSave(roomId, tempDoc);
    } finally {
      tempDoc.destroy();
    }
  }

  function getActiveDoc(roomId) {
    return docs.get(roomId) || null;
  }

  async function closeAll() {
    closing = true;
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();
    for (const entries of roomSockets.values()) {
      for (const entry of entries) {
        try {
          entry.ws.terminate();
        } catch {
          // ignore
        }
      }
    }
    roomSockets.clear();
    await Promise.allSettled(Array.from(pendingSaves.values()));
    for (const [name, doc] of docs.entries()) {
      try {
        doc.destroy();
      } catch {
        // ignore
      }
      docs.delete(name);
    }
    await new Promise((resolve) => wss.close(resolve));
  }

  function isHostOnline(roomId) {
    const hostWs = roomHosts.get(roomId);
    return Boolean(hostWs && hostWs.readyState === 1);
  }

  function requestHostZip(roomId, exportId) {
    return sendRpcToHost(roomId, {
      type: "project:zip-request",
      roomId,
      exportId,
    });
  }

  function onHostOffline(listener) {
    hostOfflineListeners.add(listener);
    return () => hostOfflineListeners.delete(listener);
  }

  function notifyRoomDeleted(roomId) {
    roomHosts.delete(roomId);
    for (const listener of hostOfflineListeners) {
      try {
        listener(roomId);
      } catch {
        // ignore
      }
    }
    const pending = debounceTimers.get(roomId);
    if (pending) {
      clearTimeout(pending);
      debounceTimers.delete(roomId);
    }
    const entries = roomSockets.get(roomId);
    if (entries) {
      for (const entry of Array.from(entries)) {
        if (entry.ws.readyState <= 1) {
          entry.ws.close(4002, "room-deleted");
        }
      }
      roomSockets.delete(roomId);
    }
    const doc = docs.get(roomId);
    if (doc) {
      docs.delete(roomId);
      try {
        doc.destroy();
      } catch {
        // ignore
      }
    }
  }

  return {
    notifyRoleChange,
    notifyRoomDeleted,
    isHostOnline,
    requestHostZip,
    onHostOffline,
    restoreRoomText,
    getActiveDoc,
    getRoomStateBuffer,
    closeAll,
  };
}
