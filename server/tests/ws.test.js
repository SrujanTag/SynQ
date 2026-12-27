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

const unique = Date.now().toString(36);
const ownerEmail = `ws_owner_${unique}@synq.dev`;
const createdRoomIds = [];

let server;
let baseUrl;
let wsUrl;
let wsHooks;

function connectYjsClient(roomId, token = null) {
  return new Promise((resolve, reject) => {
    const doc = new Y.Doc();
    const qs = token ? `?token=${encodeURIComponent(token)}` : "";
    const ws = new WebSocket(`${wsUrl}/ws/${roomId}${qs}`);
    ws.binaryType = "arraybuffer";

    let synced = false;
    let closeCode = null;
    const closePromise = new Promise((res) => {
      ws.on("close", (code) => {
        closeCode = code;
        res(code);
      });
    });

    const onUpdate = (update, origin) => {
      if (origin === "remote" || ws.readyState !== WebSocket.OPEN) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      ws.send(encoding.toUint8Array(encoder));
    };
    doc.on("update", onUpdate);

    ws.on("open", () => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeSyncStep1(encoder, doc);
      ws.send(encoding.toUint8Array(encoder));
    });

    ws.on("message", (data) => {
      const msg = new Uint8Array(data);
      const decoder = decoding.createDecoder(msg);
      const msgType = decoding.readVarUint(decoder);
      if (msgType === 0) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, doc, "remote");
        if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(encoder));
        }
        if (syncType === 1 && !synced) {
          synced = true;
          resolve({ doc, ws, closePromise, getCloseCode: () => closeCode });
        }
      }
    });

    ws.on("error", (err) => {
      if (!synced) reject(err);
    });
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

test.before(async () => {
  let hooksRef = null;
  const app = createApp({
    wsHooks: {
      notifyRoleChange: (...args) => hooksRef?.notifyRoleChange(...args),
      restoreRoomText: (...args) => hooksRef?.restoreRoomText(...args),
      getActiveDoc: (...args) => hooksRef?.getActiveDoc(...args),
    },
  });
  server = http.createServer(app);
  wsHooks = attachWsServer(server, { debounceMs: 5000 });
  hooksRef = wsHooks;
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}`;
});

test.after(async () => {
  await wsHooks.closeAll();
  if (createdRoomIds.length > 0) {
    await pool.query("DELETE FROM rooms WHERE id = ANY($1::uuid[])", [createdRoomIds]);
  }
  await pool.query("DELETE FROM users WHERE email = $1", [ownerEmail]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test("invalid room UUID rejects WebSocket upgrade cleanly", async () => {
  const err = await new Promise((resolve) => {
    const ws = new WebSocket(`${wsUrl}/ws/not-a-uuid`);
    ws.on("unexpected-response", (_req, res) => resolve({ statusCode: res.statusCode }));
    ws.on("error", (e) => resolve({ error: e }));
  });
  assert.equal(err.statusCode, 404);
});

test("two editors sync text/meta and last disconnect flushes to PostgreSQL before debounce", async () => {
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Sync Room", language: "cpp" }),
  });
  const { room } = await createRes.json();
  createdRoomIds.push(room.id);

  const clientA = await connectYjsClient(room.id);
  const clientB = await connectYjsClient(room.id);

  clientA.doc.getText("monaco").insert(0, "print('hello synq')");
  clientA.doc.getMap("meta").set("language", "python");

  await waitFor(() => clientB.doc.getText("monaco").toString() === "print('hello synq')");
  assert.equal(clientB.doc.getMap("meta").get("language"), "python");

  // Disconnect both immediately (debounceMs is 5000ms, so writeState flush must save!)
  clientA.ws.close();
  clientB.ws.close();
  await Promise.all([clientA.closePromise, clientB.closePromise]);

  // Verify PostgreSQL persisted both yjs_state and updated language
  await waitFor(async () => {
    const res = await pool.query("SELECT yjs_state, language FROM rooms WHERE id = $1", [room.id]);
    return Boolean(res.rows[0]?.yjs_state) && res.rows[0]?.language === "python";
  });

  // New client connecting later loads persisted state from Postgres
  const clientC = await connectYjsClient(room.id);
  await waitFor(() => clientC.doc.getText("monaco").toString() === "print('hello synq')");
  clientC.ws.close();
  await clientC.closePromise;
});

test("viewer write attempts are dropped server-side and role change closes socket with 4001", async () => {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: `ws_owner_${unique}`,
      email: ownerEmail,
      password: "password123",
    }),
  });
  const owner = await regRes.json();

  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      name: "ReadOnly Room",
      language: "javascript",
      default_role: "viewer",
    }),
  });
  const { room } = await createRes.json();
  createdRoomIds.push(room.id);

  const ownerClient = await connectYjsClient(room.id, owner.token);
  ownerClient.doc.getText("monaco").insert(0, "const ok = true;");

  const viewerClient = await connectYjsClient(room.id);
  await waitFor(() => viewerClient.doc.getText("monaco").toString() === "const ok = true;");

  // Viewer attempts forged Yjs write over raw WS
  viewerClient.doc.getText("monaco").insert(0, "HACKED ");
  await new Promise((r) => setTimeout(r, 150));

  // Owner must NOT receive viewer's forged write
  assert.equal(ownerClient.doc.getText("monaco").toString(), "const ok = true;");

  // Owner toggles default_role -> viewer socket closes with code 4001
  const patchRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ default_role: "editor" }),
  });
  assert.equal(patchRes.status, 200);

  const viewerCloseCode = await viewerClient.closePromise;
  assert.equal(viewerCloseCode, 4001);

  ownerClient.ws.close();
  await ownerClient.closePromise;
});
