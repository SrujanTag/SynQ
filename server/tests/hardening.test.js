import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import WebSocket from "ws";
import * as Y from "yjs";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import { pool } from "../db.js";
import { createApp } from "../app.js";
import { attachWsServer } from "../wsServer.js";
import { executeRemoteCode } from "../services/executor.js";

const unique = Date.now().toString(36);
const ownerEmail = `harden_owner_${unique}@synq.dev`;
const roomsToClean = [];

let server;
let baseUrl;
let wsUrl;
let wsHooks;

function connectRawYjsClient(roomId, token = null) {
  return new Promise((resolve, reject) => {
    const doc = new Y.Doc();
    const awareness = new awarenessProtocol.Awareness(doc);

    const qs = token ? `?token=${encodeURIComponent(token)}` : "";
    const ws = new WebSocket(`${wsUrl}/ws/${roomId}${qs}`);
    ws.binaryType = "arraybuffer";
    let synced = false;
    const closePromise = new Promise((r) =>
      ws.on("close", () => {
        doc.destroy();
        r();
      })
    );

    ws.on("open", () => {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, 0);
      syncProtocol.writeSyncStep1(enc, doc);
      ws.send(encoding.toUint8Array(enc));
    });

    ws.on("message", (data) => {
      const bytes = new Uint8Array(data);
      const dec = decoding.createDecoder(bytes);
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
          resolve({ doc, awareness, ws, closePromise });
        }
      } else if (msgType === 1) {
        awarenessProtocol.applyAwarenessUpdate(
          awareness,
          decoding.readVarUint8Array(dec),
          "remote"
        );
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
      getRoomStateBuffer: (...args) => hooksRef?.getRoomStateBuffer(...args),
    },
  });
  server = http.createServer(app);
  wsHooks = attachWsServer(server, { debounceMs: 2000 });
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
  await pool.query("DELETE FROM users WHERE email = $1", [ownerEmail]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

test("POST /api/rooms seeds initial starter code server-side and nonexistent room snapshots return 404", async () => {
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Seeded Room", language: "python", seedStarter: true }),
  });
  assert.equal(createRes.status, 201);
  const { room } = await createRes.json();
  roomsToClean.push(room.id);

  // Connecting client immediately gets server-seeded Python starter code without client seeding
  const client = await connectRawYjsClient(room.id);
  assert.match(client.doc.getText("monaco").toString(), /Hello from SynQ/);
  assert.equal(client.doc.getMap("meta").get("initialized"), true);
  assert.equal(client.doc.getMap("meta").get("language"), "python");
  client.ws.close();
  await client.closePromise;

  // Nonexistent valid UUID on GET /snapshots returns 404 (not 200 [])
  const missingUuid = "00000000-0000-4000-8000-000000000000";
  const snapRes = await fetch(`${baseUrl}/api/rooms/${missingUuid}/snapshots`);
  assert.equal(snapRes.status, 404);
});

test("offline DB-only restoreRoomText updates persisted state when zero WS clients are connected", async () => {
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Offline Restore Room",
      language: "javascript",
      seedStarter: true,
    }),
  });
  const { room } = await createRes.json();
  roomsToClean.push(room.id);

  // Save snapshot while no WS client is connected
  const saveRes = await fetch(`${baseUrl}/api/rooms/${room.id}/snapshots`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ label: "Seeded v1" }),
  });
  assert.equal(saveRes.status, 201);
  const { snapshot } = await saveRes.json();

  // Mutate DB state via restoreRoomText directly while offline, then restore snapshot while still offline
  await wsHooks.restoreRoomText(room.id, "const overwritten = 999;");
  const restoreRes = await fetch(
    `${baseUrl}/api/rooms/${room.id}/snapshots/${snapshot.id}/restore`,
    { method: "POST" }
  );
  assert.equal(restoreRes.status, 200);

  // Next client connecting sees restored starter code (not "const overwritten = 999;")
  const client = await connectRawYjsClient(room.id);
  assert.match(client.doc.getText("monaco").toString(), /Hello from SynQ/);
  client.ws.close();
  await client.closePromise;
});

test("viewer forged SYNC_STEP_2 is dropped while viewer Awareness presence is broadcast", async () => {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: `harden_owner_${unique}`,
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
      name: "Viewer Step2 Room",
      language: "javascript",
      default_role: "viewer",
    }),
  });
  const { room } = await createRes.json();
  roomsToClean.push(room.id);

  const ownerClient = await connectRawYjsClient(room.id, owner.token);
  const viewerClient = await connectRawYjsClient(room.id);

  const originalCode = ownerClient.doc.getText("monaco").toString();

  // Viewer crafts a forged SYNC_STEP_2 frame containing malicious doc mutation
  const forgedDoc = new Y.Doc();
  forgedDoc.getText("monaco").insert(0, "FORGED_STEP2 ");
  const step2Encoder = encoding.createEncoder();
  encoding.writeVarUint(step2Encoder, 0); // MESSAGE_SYNC
  syncProtocol.writeSyncStep2(step2Encoder, forgedDoc);
  viewerClient.ws.send(encoding.toUint8Array(step2Encoder));
  forgedDoc.destroy();

  // Viewer sends legitimate Awareness cursor state
  viewerClient.awareness.setLocalStateField("user", {
    name: "ViewerBob",
    color: "#10B981",
    role: "viewer",
  });
  const awEncoder = encoding.createEncoder();
  encoding.writeVarUint(awEncoder, 1); // MESSAGE_AWARENESS
  encoding.writeVarUint8Array(
    awEncoder,
    awarenessProtocol.encodeAwarenessUpdate(viewerClient.awareness, [
      viewerClient.doc.clientID,
    ])
  );
  viewerClient.ws.send(encoding.toUint8Array(awEncoder));

  // Owner receives viewer's Awareness presence
  await waitFor(() => {
    for (const st of ownerClient.awareness.getStates().values()) {
      if (st?.user?.name === "ViewerBob") return true;
    }
    return false;
  });

  // Owner's document text was NOT mutated by forged SYNC_STEP_2
  assert.equal(ownerClient.doc.getText("monaco").toString(), originalCode);

  ownerClient.ws.close();
  viewerClient.ws.close();
  await Promise.all([ownerClient.closePromise, viewerClient.closePromise]);
});

test("executeRemoteCode maps upstream 403 to 502 and reports signal-killed runs as non-zero exit", async () => {
  let nextStatus = 403;
  let nextBody = { message: "Invalid API key" };

  const fakeUpstream = http.createServer((_req, res) => {
    res.writeHead(nextStatus, { "Content-Type": "application/json" });
    res.end(JSON.stringify(nextBody));
  });
  await new Promise((r) => fakeUpstream.listen(0, r));
  const upstreamUrl = `http://127.0.0.1:${fakeUpstream.address().port}/execute`;

  const prevKey = process.env.ONLINECOMPILER_API_KEY;
  const prevUrl = process.env.ONLINECOMPILER_API_URL;
  process.env.ONLINECOMPILER_API_KEY = "test-key";
  process.env.ONLINECOMPILER_API_URL = upstreamUrl;

  try {
    // Upstream 403 maps to 502 Bad Gateway (not 403 Forbidden)
    await assert.rejects(
      () => executeRemoteCode({ language: "python", code: "print(1)" }),
      (err) => err.statusCode === 502
    );

    // Signal-killed run (code: null, signal: SIGKILL) returns non-zero exitCode + stderr signal note
    nextStatus = 200;
    nextBody = {
      run: { stdout: "", stderr: "", code: null, signal: "SIGKILL" },
    };
    const res = await executeRemoteCode({ language: "python", code: "while True: pass" });
    assert.notEqual(res.exitCode, 0);
    assert.match(res.stderr, /SIGKILL/);
  } finally {
    process.env.ONLINECOMPILER_API_KEY = prevKey || "";
    if (prevUrl === undefined) delete process.env.ONLINECOMPILER_API_URL;
    else process.env.ONLINECOMPILER_API_URL = prevUrl;
    await new Promise((r) => fakeUpstream.close(r));
  }
});
