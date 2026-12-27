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
import { signToken } from "../middleware/auth.js";

const unique = Date.now().toString(36);
const emailsToClean = [];
const roomsToClean = [];

let server;
let baseUrl;
let wsUrl;
let wsHooks;

function connectClient(roomId) {
  return new Promise((resolve, reject) => {
    const doc = new Y.Doc();
    const ws = new WebSocket(`${wsUrl}/ws/${roomId}`);
    ws.binaryType = "arraybuffer";
    let synced = false;
    const closePromise = new Promise((r) => ws.on("close", r));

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

test.before(async () => {
  let hooksRef = null;
  const app = createApp({
    wsHooks: {
      notifyRoleChange: (...args) => hooksRef?.notifyRoleChange(...args),
      restoreRoomText: (...args) => hooksRef?.restoreRoomText(...args),
      getActiveDoc: (...args) => hooksRef?.getActiveDoc(...args),
      getRoomStateBuffer: (...args) => hooksRef?.getRoomStateBuffer(...args),
    },
  });
  server = http.createServer(app);
  wsHooks = attachWsServer(server, { debounceMs: 5000 });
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
  if (emailsToClean.length) {
    await pool.query("DELETE FROM users WHERE email = ANY($1::text[])", [emailsToClean]);
  }
  await new Promise((r) => server.close(r));
  await pool.end();
});

test("CORS rejects unlisted origins while allowing configured CLIENT_URL", async () => {
  const allowed = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: "http://localhost:5173" },
  });
  assert.equal(allowed.headers.get("access-control-allow-origin"), "http://localhost:5173");

  const blocked = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: "https://evil.example" },
  });
  assert.equal(blocked.headers.get("access-control-allow-origin"), null);
});

test("signToken throws when JWT_SECRET is missing instead of using hardcoded fallback", () => {
  const prev = process.env.JWT_SECRET;
  process.env.JWT_SECRET = "";
  try {
    assert.throws(
      () => signToken({ id: 1, username: "a", email: "a@b.com" }),
      /JWT_SECRET/i
    );
  } finally {
    process.env.JWT_SECRET = prev;
  }
});

test("register enforces case-insensitive username uniqueness", async () => {
  const e1 = `case1_${unique}@synq.dev`;
  const e2 = `case2_${unique}@synq.dev`;
  emailsToClean.push(e1, e2);

  const r1 = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: `CaseUser_${unique}`,
      email: e1,
      password: "password123",
    }),
  });
  assert.equal(r1.status, 201);

  const r2 = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: `caseuser_${unique}`,
      email: e2,
      password: "password123",
    }),
  });
  assert.equal(r2.status, 409);
});

test("rapid disconnect + immediate reconnect and getRoomStateBuffer preserve edits without race loss", async () => {
  const res = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Race Room", language: "python" }),
  });
  const { room } = await res.json();
  roomsToClean.push(room.id);

  assert.equal(typeof wsHooks.getRoomStateBuffer, "function");

  const c1 = await connectClient(room.id);
  c1.doc.getText("monaco").insert(0, "x = 12345");
  await new Promise((r) => setTimeout(r, 40));

  // Immediately close and immediately reconnect (no wait between close and open)
  c1.ws.close();
  const c2 = await connectClient(room.id);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(c2.doc.getText("monaco").toString(), "x = 12345");

  const buf = await wsHooks.getRoomStateBuffer(room.id);
  assert.ok(Buffer.isBuffer(buf) && buf.length > 0);
  const checkDoc = new Y.Doc();
  Y.applyUpdate(checkDoc, new Uint8Array(buf));
  assert.equal(checkDoc.getText("monaco").toString(), "x = 12345");
  checkDoc.destroy();

  c2.ws.close();
  await Promise.all([c1.closePromise, c2.closePromise]);
});
