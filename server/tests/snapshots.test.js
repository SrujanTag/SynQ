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
const ownerEmail = `snap_owner_${unique}@synq.dev`;
const createdRoomIds = [];

let server;
let baseUrl;
let wsUrl;
let wsHooks;

function connectClient(roomId, token = null) {
  return new Promise((resolve, reject) => {
    const doc = new Y.Doc();
    const qs = token ? `?token=${encodeURIComponent(token)}` : "";
    const ws = new WebSocket(`${wsUrl}/ws/${roomId}${qs}`);
    ws.binaryType = "arraybuffer";
    let synced = false;

    doc.on("update", (update, origin) => {
      if (origin === "remote" || ws.readyState !== WebSocket.OPEN) return;
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeUpdate(encoder, update);
      ws.send(encoding.toUint8Array(encoder));
    });

    ws.on("open", () => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, 0);
      syncProtocol.writeSyncStep1(encoder, doc);
      ws.send(encoding.toUint8Array(encoder));
    });

    ws.on("message", (data) => {
      const decoder = decoding.createDecoder(new Uint8Array(data));
      if (decoding.readVarUint(decoder) === 0) {
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, 0);
        const syncType = syncProtocol.readSyncMessage(decoder, encoder, doc, "remote");
        if (encoding.length(encoder) > 1 && ws.readyState === WebSocket.OPEN) {
          ws.send(encoding.toUint8Array(encoder));
        }
        if (syncType === 1 && !synced) {
          synced = true;
          resolve({ doc, ws });
        }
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
  wsHooks = attachWsServer(server, { debounceMs: 2000 });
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

test("editors can save and CRDT-safely restore snapshots live while viewers get 403", async () => {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: `snap_owner_${unique}`,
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
      name: "Snapshot Room",
      language: "javascript",
      default_role: "viewer",
    }),
  });
  const { room } = await createRes.json();
  createdRoomIds.push(room.id);

  const client = await connectClient(room.id, owner.token);
  client.doc.getText("monaco").insert(0, "console.log('v1');");

  // Wait for server Y.Doc to receive v1
  await waitFor(
    () => wsHooks.getActiveDoc(room.id)?.getText("monaco").toString() === "console.log('v1');"
  );

  // Save snapshot v1
  const saveRes = await fetch(`${baseUrl}/api/rooms/${room.id}/snapshots`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ label: "Initial v1" }),
  });
  assert.equal(saveRes.status, 201);
  const { snapshot } = await saveRes.json();
  assert.equal(snapshot.label, "Initial v1");

  // Viewer cannot save snapshot -> 403
  const viewerSave = await fetch(`${baseUrl}/api/rooms/${room.id}/snapshots`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Forbidden" }),
  });
  assert.equal(viewerSave.status, 403);

  // Edit live code to v2
  client.doc.transact(() => {
    const t = client.doc.getText("monaco");
    t.delete(0, t.length);
    t.insert(0, "console.log('v2 - newer edit');");
  });
  await waitFor(
    () =>
      wsHooks.getActiveDoc(room.id)?.getText("monaco").toString() ===
      "console.log('v2 - newer edit');"
  );

  // List snapshots without leaking binary state
  const listRes = await fetch(`${baseUrl}/api/rooms/${room.id}/snapshots`);
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.snapshots.length, 1);
  assert.equal(listBody.snapshots[0].snapshot_state, undefined);

  // Viewer cannot restore -> 403
  const viewerRestore = await fetch(
    `${baseUrl}/api/rooms/${room.id}/snapshots/${snapshot.id}/restore`,
    { method: "POST" }
  );
  assert.equal(viewerRestore.status, 403);

  // Owner restores v1 -> connected live client immediately sees v1
  const restoreRes = await fetch(
    `${baseUrl}/api/rooms/${room.id}/snapshots/${snapshot.id}/restore`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}` },
    }
  );
  assert.equal(restoreRes.status, 200);
  const restoreBody = await restoreRes.json();
  assert.equal(restoreBody.restoredText, "console.log('v1');");

  await waitFor(() => client.doc.getText("monaco").toString() === "console.log('v1');");

  client.ws.close();
});
