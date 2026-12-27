import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { pool } from "../db.js";
import { createApp } from "../app.js";

const unique = Date.now().toString(36);
const ownerEmail = `owner_${unique}@synq.dev`;
const memberEmail = `member_${unique}@synq.dev`;
const createdRoomIds = [];

let server;
let baseUrl;
let roleChanges = [];

test.before(async () => {
  const wsHooks = {
    notifyRoleChange(roomId, targetUserId = null) {
      roleChanges.push({ roomId, targetUserId });
    },
  };
  server = http.createServer(createApp({ wsHooks }));
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  if (createdRoomIds.length > 0) {
    await pool.query("DELETE FROM rooms WHERE id = ANY($1::uuid[])", [createdRoomIds]);
  }
  await pool.query("DELETE FROM users WHERE email = ANY($1::text[])", [
    [ownerEmail, memberEmail],
  ]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

async function registerUser(username, email) {
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, email, password: "password123" }),
  });
  assert.equal(res.status, 201);
  return res.json();
}

test("guest room creation enforces editor default and malformed UUID returns 404", async () => {
  // Guest creating viewer room rejected with 400
  const badGuest = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Locked Guest Room", default_role: "viewer" }),
  });
  assert.equal(badGuest.status, 400);

  // Guest creating normal room succeeds with default_role: editor
  const guestRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Guest Room", language: "python" }),
  });
  assert.equal(guestRes.status, 201);
  const guestBody = await guestRes.json();
  createdRoomIds.push(guestBody.room.id);
  assert.equal(guestBody.room.owner_id, null);
  assert.equal(guestBody.room.default_role, "editor");
  assert.equal(guestBody.role, "editor");
  assert.equal(guestBody.isOwner, false);

  // Malformed UUID returns 404 (not 500)
  const malformed = await fetch(`${baseUrl}/api/rooms/not-a-uuid`);
  assert.equal(malformed.status, 404);
});

test("owner controls default_role, room renaming, and member role overrides", async () => {
  roleChanges = [];
  const owner = await registerUser(`owner_${unique}`, ownerEmail);
  const member = await registerUser(`member_${unique}`, memberEmail);

  // Signed-in owner creates viewer-by-default room
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      name: "Interview Room",
      language: "cpp",
      default_role: "viewer",
    }),
  });
  assert.equal(createRes.status, 201);
  const { room, role, isOwner } = await createRes.json();
  createdRoomIds.push(room.id);
  assert.equal(role, "editor");
  assert.equal(isOwner, true);
  assert.equal(room.default_role, "viewer");

  // Another user fetching room gets viewer role
  const viewRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    headers: { Authorization: `Bearer ${member.token}` },
  });
  assert.equal(viewRes.status, 200);
  const viewBody = await viewRes.json();
  assert.equal(viewBody.role, "viewer");
  assert.equal(viewBody.isOwner, false);

  // Non-owner cannot PATCH room -> 403
  const forbiddenPatch = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${member.token}`,
    },
    body: JSON.stringify({ name: "Hijacked" }),
  });
  assert.equal(forbiddenPatch.status, 403);

  // Owner promotes member to editor -> triggers notifyRoleChange
  const memberRes = await fetch(`${baseUrl}/api/rooms/${room.id}/members`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ identifier: member.user.username, role: "editor" }),
  });
  assert.equal(memberRes.status, 200);
  assert.equal(roleChanges.length, 1);
  assert.equal(roleChanges[0].targetUserId, member.user.id);

  // Promoted member now gets role: editor
  const promotedRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    headers: { Authorization: `Bearer ${member.token}` },
  });
  const promotedBody = await promotedRes.json();
  assert.equal(promotedBody.role, "editor");

  // Owner updates room name & default_role -> triggers notifyRoleChange
  const patchRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ name: "Renamed Room", default_role: "editor" }),
  });
  assert.equal(patchRes.status, 200);
  const patchBody = await patchRes.json();
  assert.equal(patchBody.room.name, "Renamed Room");
  assert.equal(patchBody.room.default_role, "editor");
  assert.equal(roleChanges.length, 2);
});
