import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import * as syncProtocol from "y-protocols/sync";
import { pool } from "../db.js";
import { createApp } from "../app.js";
import { attachWsServer } from "../wsServer.js";

const MESSAGE_RPC = 100;
const unique = Date.now().toString(36);
const ownerEmail = `ls_owner_${unique}@synq.dev`;
const viewerEmail = `ls_viewer_${unique}@synq.dev`;
const editorEmail = `ls_editor_${unique}@synq.dev`;
const outsiderEmail = `ls_outsider_${unique}@synq.dev`;
const roomsToClean = [];

let server;
let baseUrl;
let wsUrl;
let wsHooks;

function sendRpc(ws, payload) {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MESSAGE_RPC);
  encoding.writeVarString(enc, JSON.stringify(payload));
  ws.send(encoding.toUint8Array(enc));
}

function connectClient(roomId, token = null) {
  return new Promise((resolve, reject) => {
    const doc = new Y.Doc();
    const rpcMessages = [];
    const qs = token ? `?token=${encodeURIComponent(token)}` : "";
    const ws = new WebSocket(`${wsUrl}/ws/${roomId}${qs}`);
    ws.binaryType = "arraybuffer";
    let synced = false;
    let closeCode = null;
    const closePromise = new Promise((r) => {
      ws.on("close", (code) => {
        closeCode = code;
        doc.destroy();
        r(code);
      });
    });

    doc.on("update", (update, origin) => {
      if (origin === "remote" || ws.readyState !== WebSocket.OPEN) return;
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeUpdate(enc, update);
      ws.send(encoding.toUint8Array(enc));
    });

    ws.on("open", () => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeSyncStep1(enc, doc);
      ws.send(encoding.toUint8Array(enc));
    });

    ws.on("message", (data) => {
      const dec = decoding.createDecoder(new Uint8Array(data));
      const msgType = decoding.readVarUint(dec);
      if (msgType === 0) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, 0);
        const syncType = syncProtocol.readSyncMessage(dec, enc, doc, "remote");
        if (encoding.length(enc) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(enc));
        }
        if (syncType === 1 && !synced) {
          synced = true;
          resolve({ doc, ws, rpcMessages, closePromise, getCloseCode: () => closeCode });
        }
      } else if (msgType === MESSAGE_RPC) {
        const json = decoding.readVarString(dec);
        rpcMessages.push(JSON.parse(json));
      }
    });

    ws.on("error", (err) => !synced && reject(err));
  });
}

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out waiting for condition");
}

async function registerUser(username, email) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, email, password: "password123" }),
  });
  return res.json();
}

test.before(async () => {
  let hooksRef = null;
  const app = createApp({
    wsHooks: {
      notifyRoleChange: (...args) => hooksRef?.notifyRoleChange(...args),
      notifyRoomDeleted: (...args) => hooksRef?.notifyRoomDeleted?.(...args),
      isHostOnline: (...args) => hooksRef?.isHostOnline?.(...args) ?? false,
      requestHostZip: (...args) => hooksRef?.requestHostZip?.(...args) ?? false,
      restoreRoomText: (...args) => hooksRef?.restoreRoomText(...args),
      getActiveDoc: (...args) => hooksRef?.getActiveDoc(...args),
      getRoomStateBuffer: (...args) => hooksRef?.getRoomStateBuffer(...args),
    },
  });
  server = http.createServer(app);
  wsHooks = attachWsServer(server, { debounceMs: 500 });
  hooksRef = wsHooks;
  await new Promise((r) => server.listen(0, r));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}`;
});

test.after(async () => {
  await wsHooks.closeAll();
  if (roomsToClean.length) {
    await pool.query("DELETE FROM rooms WHERE id = ANY($1::uuid[])", [roomsToClean]);
  }
  await pool.query("DELETE FROM users WHERE email = ANY($1::text[])", [
    [ownerEmail, viewerEmail, editorEmail, outsiderEmail],
  ]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test("private room WS rejects outsider with 403, relays host RPC with RBAC, goes offline cleanly, and closes with 4002 on delete", async () => {
  const owner = await registerUser(`ls_owner_${unique}`, ownerEmail);
  const viewer = await registerUser(`ls_viewer_${unique}`, viewerEmail);
  const editor = await registerUser(`ls_editor_${unique}`, editorEmail);
  const outsider = await registerUser(`ls_outsider_${unique}`, outsiderEmail);

  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      name: "Live Share Room",
      language: "javascript",
      default_role: "none",
    }),
  });
  const { room } = await createRes.json();
  roomsToClean.push(room.id);

  // Add viewer & editor members
  await fetch(`${baseUrl}/api/rooms/${room.id}/members`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ identifier: viewer.user.username, role: "viewer" }),
  });
  await fetch(`${baseUrl}/api/rooms/${room.id}/members`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ identifier: editor.user.username, role: "editor" }),
  });

  // Outsider WS upgrade rejected with 403
  const outsiderErr = await new Promise((resolve) => {
    const ws = new WebSocket(`${wsUrl}/ws/${room.id}?token=${outsider.token}`);
    ws.on("open", () => {
      ws.close();
      resolve({ statusCode: 101 });
    });
    ws.on("unexpected-response", (_req, res) => resolve({ statusCode: res.statusCode }));
    ws.on("error", (e) => resolve({ error: e }));
  });
  assert.equal(outsiderErr.statusCode, 403);

  const hostClient = await connectClient(room.id, owner.token);
  const viewerClient = await connectClient(room.id, viewer.token);
  const editorClient = await connectClient(room.id, editor.token);

  // Non-owner trying to register as host is ignored
  sendRpc(editorClient.ws, {
    type: "host:register",
    folderName: "fake",
    hostName: "Fake",
    tree: { "hack.js": { type: "file", size: 10 } },
  });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(wsHooks.isHostOnline(room.id), false);

  // Owner registers as host -> marks host online and syncs tree
  sendRpc(hostClient.ws, {
    type: "host:register",
    folderName: "synq-demo",
    hostName: owner.user.username,
    tree: {
      src: { type: "dir" },
      "src/index.js": { type: "file", size: 24 },
    },
  });
  await waitFor(() => wsHooks.isHostOnline(room.id) === true);
  await waitFor(() => editorClient.doc.getMap("meta").get("hostOnline") === true);
  assert.equal(editorClient.doc.getMap("meta").get("folderName"), "synq-demo");
  assert.deepEqual(editorClient.doc.getMap("tree").get("src/index.js"), {
    type: "file",
    size: 24,
  });

  // Collaborator requests file -> forwarded to host
  sendRpc(viewerClient.ws, { type: "file:request", path: "src/index.js" });
  await waitFor(() =>
    hostClient.rpcMessages.some((m) => m.type === "file:request" && m.path === "src/index.js")
  );

  // Viewer forging fs:create & fs:delete is dropped server-side
  sendRpc(viewerClient.ws, { type: "fs:create", path: "evil.js", entryType: "file" });
  sendRpc(viewerClient.ws, { type: "fs:delete", path: "src/index.js" });
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(
    hostClient.rpcMessages.some((m) => m.type === "fs:create" || m.type === "fs:delete"),
    false
  );

  // Editor sending fs:create IS forwarded to host
  sendRpc(editorClient.ws, { type: "fs:create", path: "src/utils.js", entryType: "file" });
  await waitFor(() =>
    hostClient.rpcMessages.some((m) => m.type === "fs:create" && m.path === "src/utils.js")
  );

  // Host populates a file into yFiles (simulating disk read)
  hostClient.doc.transact(() => {
    const t = new Y.Text();
    t.insert(0, "console.log('host file');");
    hostClient.doc.getMap("files").set("src/index.js", t);
  });
  await waitFor(
    () =>
      editorClient.doc.getMap("files").get("src/index.js")?.toString() ===
      "console.log('host file');"
  );

  // Host disconnects -> room goes offline, ephemeral yFiles/yTree cleared, Postgres yjs_state stays NULL
  hostClient.ws.close();
  await hostClient.closePromise;
  await waitFor(() => wsHooks.isHostOnline(room.id) === false);
  await waitFor(() => editorClient.doc.getMap("meta").get("hostOnline") === false);
  assert.equal(editorClient.doc.getMap("tree").size, 0);
  assert.equal(editorClient.doc.getMap("files").size, 0);
  await waitFor(() => editorClient.rpcMessages.some((m) => m.type === "host:offline"));

  const dbCheck = await pool.query(
    "SELECT yjs_state, host_folder_name FROM rooms WHERE id = $1",
    [room.id]
  );
  assert.equal(dbCheck.rows[0].yjs_state, null);
  assert.equal(dbCheck.rows[0].host_folder_name, "synq-demo");

  // Deleting room closes remaining collaborator sockets with code 4002
  const delRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  assert.equal(delRes.status, 200);
  const editorCloseCode = await editorClient.closePromise;
  const viewerCloseCode = await viewerClient.closePromise;
  assert.equal(editorCloseCode, 4002);
  assert.equal(viewerCloseCode, 4002);
});
