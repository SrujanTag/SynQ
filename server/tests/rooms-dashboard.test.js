import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { pool } from "../db.js";
import { createApp } from "../app.js";

const unique = Date.now().toString(36);
const ownerEmail = `dash_owner_${unique}@synq.dev`;
const memberEmail = `dash_member_${unique}@synq.dev`;
const outsiderEmail = `dash_outsider_${unique}@synq.dev`;
const createdRoomIds = [];

let server;
let baseUrl;
let roleChanges = [];
let deletedRooms = [];

test.before(async () => {
  const wsHooks = {
    notifyRoleChange(roomId, targetUserId = null) {
      roleChanges.push({ roomId, targetUserId });
    },
    notifyRoomDeleted(roomId) {
      deletedRooms.push(roomId);
    },
    isHostOnline() {
      return false;
    },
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
    [ownerEmail, memberEmail, outsiderEmail],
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
  assert.equal(res.status, 201);
  return res.json();
}

test("private room blocks uninvited users, shows in sharedRooms when invited, revokes cleanly, and deletes", async () => {
  roleChanges = [];
  deletedRooms = [];

  const owner = await registerUser(`dash_owner_${unique}`, ownerEmail);
  const member = await registerUser(`dash_member_${unique}`, memberEmail);
  const outsider = await registerUser(`dash_outsider_${unique}`, outsiderEmail);

  // Guest cannot create a private room (default_role: "none")
  const badGuest = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Bad Guest Room", default_role: "none" }),
  });
  assert.equal(badGuest.status, 400);

  // Owner creates private room (default_role: "none")
  const createRes = await fetch(`${baseUrl}/api/rooms`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      name: "Secret Project",
      language: "javascript",
      default_role: "none",
    }),
  });
  assert.equal(createRes.status, 201);
  const { room } = await createRes.json();
  createdRoomIds.push(room.id);
  assert.equal(room.default_role, "none");

  // Uninvited outsider gets 403 on GET /api/rooms/:id and GET /snapshots
  const deniedGet = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    headers: { Authorization: `Bearer ${outsider.token}` },
  });
  assert.equal(deniedGet.status, 403);
  const deniedSnaps = await fetch(`${baseUrl}/api/rooms/${room.id}/snapshots`, {
    headers: { Authorization: `Bearer ${outsider.token}` },
  });
  assert.equal(deniedSnaps.status, 403);

  // Guest gets 403 too
  const deniedGuest = await fetch(`${baseUrl}/api/rooms/${room.id}`);
  assert.equal(deniedGuest.status, 403);

  // Owner invites member as editor
  const addRes = await fetch(`${baseUrl}/api/rooms/${room.id}/members`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ identifier: member.user.username, role: "editor" }),
  });
  assert.equal(addRes.status, 200);

  // Member sees room in GET /api/rooms under sharedRooms with hostOnline: false
  const memberListRes = await fetch(`${baseUrl}/api/rooms`, {
    headers: { Authorization: `Bearer ${member.token}` },
  });
  assert.equal(memberListRes.status, 200);
  const memberList = await memberListRes.json();
  assert.ok(Array.isArray(memberList.ownedRooms));
  assert.ok(Array.isArray(memberList.sharedRooms));
  const shared = memberList.sharedRooms.find((r) => r.id === room.id);
  assert.ok(shared, "room should appear in sharedRooms");
  assert.equal(shared.member_role, "editor");
  assert.equal(shared.owner_username, owner.user.username);
  assert.equal(shared.hostOnline, false);

  // Owner sees room in ownedRooms
  const ownerListRes = await fetch(`${baseUrl}/api/rooms`, {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  const ownerList = await ownerListRes.json();
  const owned = ownerList.ownedRooms.find((r) => r.id === room.id);
  assert.ok(owned, "room should appear in ownedRooms");
  assert.equal(owned.hostOnline, false);

  // Owner updates host_folder_name via PATCH
  const patchRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({ host_folder_name: "my-app" }),
  });
  assert.equal(patchRes.status, 200);
  const patchBody = await patchRes.json();
  assert.equal(patchBody.room.host_folder_name, "my-app");

  // Owner revokes member access -> triggers notifyRoleChange and member gets 403
  roleChanges = [];
  const revokeRes = await fetch(
    `${baseUrl}/api/rooms/${room.id}/members/${member.user.id}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${owner.token}` },
    }
  );
  assert.equal(revokeRes.status, 200);
  assert.equal(roleChanges.length, 1);
  assert.equal(roleChanges[0].targetUserId, member.user.id);

  const afterRevoke = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    headers: { Authorization: `Bearer ${member.token}` },
  });
  assert.equal(afterRevoke.status, 403);

  // Non-owner cannot delete room -> 403
  const badDelete = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${member.token}` },
  });
  assert.equal(badDelete.status, 403);

  // Owner deletes room -> 200, notifyRoomDeleted fires, subsequent GET returns 404
  const delRes = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  assert.equal(delRes.status, 200);
  assert.deepEqual(deletedRooms, [room.id]);

  const afterDelete = await fetch(`${baseUrl}/api/rooms/${room.id}`, {
    headers: { Authorization: `Bearer ${owner.token}` },
  });
  assert.equal(afterDelete.status, 404);
});
