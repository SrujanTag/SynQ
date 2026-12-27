import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { pool } from "../db.js";
import { createApp } from "../app.js";

const unique = Date.now().toString(36);
const ownerEmail = `zip_owner_${unique}@synq.dev`;
const viewerEmail = `zip_viewer_${unique}@synq.dev`;
const createdRoomIds = [];

let server;
let baseUrl;
let hostOnline = false;
let lastZipRequest = null;

test.before(async () => {
  const wsHooks = {
    isHostOnline: () => hostOnline,
    requestHostZip: (roomId, exportId) => {
      if (!hostOnline) return false;
      lastZipRequest = { roomId, exportId };
      return true;
    },
    onHostOffline: () => () => {},
  };
  server = http.createServer(createApp({ wsHooks }));
  await new Promise((r) => server.listen(0, r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (createdRoomIds.length > 0) {
    await pool.query("DELETE FROM rooms WHERE id = ANY($1::uuid[])", [createdRoomIds]);
  }
  await pool.query("DELETE FROM users WHERE email = ANY($1::text[])", [
    [ownerEmail, viewerEmail],
  ]);
  await new Promise((r) => server.close(r));
  await pool.end();
});

async function registerUser(username, email) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, email, password: "password123" }),
  });
  return res.json();
}

test("GET /api/rooms/:id/export enforces 403/503 and streams host POST bytes directly to collaborator", async () => {
  const owner = await registerUser(`zip_owner_${unique}`, ownerEmail);
  const viewer = await registerUser(`zip_viewer_${unique}`, viewerEmail);

  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      name: "Export Room",
      language: "cpp",
      default_role: "none",
    }),
  });
  const { room } = await createRes.json();
  createdRoomIds.push(room.id);

  // Uninvited user -> 403
  const denied = await fetch(`${baseUrl}/api/rooms/${room.id}/export`, {
    headers: { Authorization: `Bearer ${viewer.token}` },
  });
  assert.equal(denied.status, 403);

  // Add viewer
  await fetch(`${baseUrl}/api/rooms/${room.id}/members`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ identifier: viewer.user.username, role: "viewer" }),
  });

  // Host offline -> 503
  hostOnline = false;
  const offlineRes = await fetch(`${baseUrl}/api/rooms/${room.id}/export?token=${viewer.token}`);
  assert.equal(offlineRes.status, 503);

  // Host online -> collaborator starts GET, host streams payload to POST, collaborator receives exact bytes
  hostOnline = true;
  lastZipRequest = null;

  const downloadPromise = fetch(`${baseUrl}/api/rooms/${room.id}/export?token=${viewer.token}`);

  // Wait for rendezvous to fire requestHostZip
  for (let i = 0; i < 40 && !lastZipRequest; i++) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(lastZipRequest, "expected requestHostZip to be invoked");
  assert.equal(lastZipRequest.roomId, room.id);

  const payloadBytes = Buffer.from("PK\x03\x04fake-zip-stream-payload");

  // Non-owner cannot upload export stream -> 403
  const badUpload = await fetch(
    `${baseUrl}/api/rooms/${room.id}/export/${lastZipRequest.exportId}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${viewer.token}`,
        "Content-Type": "application/zip",
      },
      body: payloadBytes,
    }
  );
  assert.equal(badUpload.status, 403);

  // Owner streams zip bytes
  const uploadRes = await fetch(
    `${baseUrl}/api/rooms/${room.id}/export/${lastZipRequest.exportId}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${owner.token}`,
        "Content-Type": "application/zip",
      },
      body: payloadBytes,
    }
  );
  assert.equal(uploadRes.status, 200);

  const downloadRes = await downloadPromise;
  assert.equal(downloadRes.status, 200);
  assert.equal(downloadRes.headers.get("content-type"), "application/zip");
  const received = Buffer.from(await downloadRes.arrayBuffer());
  assert.deepEqual(received, payloadBytes);
});
