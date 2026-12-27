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
const ownerEmail = `sec_owner_${unique}@synq.dev`;
const memberEmail = `sec_member_${unique}@synq.dev`;
const outsiderEmail = `sec_outsider_${unique}@synq.dev`;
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
    const qs = token ? `?token=${encodeURIComponent(token)}` : "";
    const ws = new WebSocket(`${wsUrl}/ws/${roomId}${qs}`);
    ws.binaryType = "arraybuffer";
    let synced = false;
    const closePromise = new Promise((r) =>
      ws.on("close", (code) => {
        doc.destroy();
        r(code);
      })
    );

    ws.on("open", () => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeSyncStep1(enc, doc);
      ws.send(encoding.toUint8Array(enc));
    });

    ws.on("message", (data) => {
      const dec = decoding.createDecoder(new Uint8Array(data));
      if (decoding.readVarUint(dec) === 0) {
        const enc = encoding.createEncoder();
        encoding.writeVarUint(enc, 0);
        const syncType = syncProtocol.readSyncMessage(dec, enc, doc, "remote");
        if (encoding.length(enc) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(enc));
        }
        if (syncType === 1 && !synced) {
          synced = true;
          resolve({ doc, ws, closePromise });
        }
      }
    });

    ws.on("error", (err) => !synced && reject(err));
  });
}

async function waitFor(fn, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out");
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
      onHostOffline: (...args) => hooksRef?.onHostOffline?.(...args) ?? (() => {}),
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
    [ownerEmail, memberEmail, outsiderEmail],
  ]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test("snapshots are blocked during live host sessions, /execute blocks private outsider, and member revoke closes WS with 4001", async () => {
  const owner = await registerUser(`sec_owner_${unique}`, ownerEmail);
  const member = await registerUser(`sec_member_${unique}`, memberEmail);
  const outsider = await registerUser(`sec_outsider_${unique}`, outsiderEmail);

  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      name: "Security Test Room",
      language: "python",
      default_role: "none",
    }),
  });
  const { room } = await createRes.json();
  roomsToClean.push(room.id);

  // Outsider blocked on POST /api/execute -> 403
  const execDenied = await fetch(`${baseUrl}/api/execute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${outsider.token}`,
    },
    body: JSON.stringify({ roomId: room.id, language: "python", code: "print(1)" }),
  });
  assert.equal(execDenied.status, 403);

  // Add member as editor and connect both owner (host) and member
  await fetch(`${baseUrl}/api/rooms/${room.id}/members`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ identifier: member.user.username, role: "editor" }),
  });

  const hostClient = await connectClient(room.id, owner.token);
  const memberClient = await connectClient(room.id, member.token);

  sendRpc(hostClient.ws, {
    type: "host:register",
    folderName: "secret-repo",
    hostName: owner.user.username,
    tree: { "app.py": { type: "file", size: 12 } },
  });
  await waitFor(() => wsHooks.isHostOnline(room.id) === true);

  // Snapshot creation MUST be rejected with 409 while host session is live (zero persistence)
  const snapRes = await fetch(`${baseUrl}/api/rooms/${room.id}/snapshots`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${member.token}`,
    },
    body: JSON.stringify({ label: "Exfiltrate host code" }),
  });
  assert.equal(snapRes.status, 409);

  // Revoking member MUST close their real open WebSocket with code 4001
  const revokeRes = await fetch(
    `${baseUrl}/api/rooms/${room.id}/members/${member.user.id}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${owner.token}` },
    }
  );
  assert.equal(revokeRes.status, 200);
  const closeCode = await memberClient.closePromise;
  assert.equal(closeCode, 4001);

  hostClient.ws.close();
  await hostClient.closePromise;
});

test("stale JWT for a deleted user returns 401 instead of 500 on POST /api/rooms", async () => {
  const ghostEmail = `ghost_${unique}@synq.dev`;
  const ghost = await registerUser(`ghost_${unique}`, ghostEmail);
  await pool.query("DELETE FROM users WHERE id = $1", [ghost.user.id]);

  const res = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${ghost.token}`,
    },
    body: JSON.stringify({
      name: "Stale Token Room",
      language: "javascript",
      default_role: "none",
    }),
  });
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.match(body.error, /session expired|sign in/i);
});
