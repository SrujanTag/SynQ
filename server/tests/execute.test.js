import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { pool } from "../db.js";
import { createApp } from "../app.js";

const unique = Date.now().toString(36);
const ownerEmail = `exec_owner_${unique}@synq.dev`;
const createdRoomIds = [];

let server;
let baseUrl;
let mockServer;
let mockBaseUrl;

test.before(async () => {
  // Real local HTTP test double for OnlineCompiler Piston-compatible API
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  mockServer = http.createServer(
    createApp({
      executor: async ({ language, code, stdin }) => ({
        stdout: `ran ${language}: ${code.length} bytes (stdin=${stdin || ""})`,
        stderr: "",
        exitCode: 0,
        language,
      }),
      rateLimitMax: 3,
    })
  );
  await new Promise((resolve) => mockServer.listen(0, resolve));
  mockBaseUrl = `http://127.0.0.1:${mockServer.address().port}`;
});

test.after(async () => {
  if (createdRoomIds.length > 0) {
    await pool.query("DELETE FROM rooms WHERE id = ANY($1::uuid[])", [createdRoomIds]);
  }
  await pool.query("DELETE FROM users WHERE email = $1", [ownerEmail]);
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => mockServer.close(resolve));
  await pool.end();
});

test("POST /api/execute validates missing API key, bad input, oversized code, and viewer RBAC", async () => {
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: `exec_owner_${unique}`,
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
      name: "Exec Room",
      language: "python",
      default_role: "viewer",
    }),
  });
  const { room } = await createRes.json();
  createdRoomIds.push(room.id);

  // Viewer cannot execute code -> 403
  const viewerRes = await fetch(`${baseUrl}/api/execute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      roomId: room.id,
      language: "python",
      code: "print(1)",
    }),
  });
  assert.equal(viewerRes.status, 403);

  // Unsupported language -> 400
  const badLang = await fetch(`${baseUrl}/api/execute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      roomId: room.id,
      language: "ruby",
      code: "puts 1",
    }),
  });
  assert.equal(badLang.status, 400);

  // Oversized code (>64KB) -> 413
  const hugeRes = await fetch(`${baseUrl}/api/execute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      roomId: room.id,
      language: "python",
      code: "a".repeat(70 * 1024),
    }),
  });
  assert.equal(hugeRes.status, 413);

  // Missing ONLINECOMPILER_API_KEY -> 503 with helpful message
  const prevKey = process.env.ONLINECOMPILER_API_KEY;
  process.env.ONLINECOMPILER_API_KEY = "";
  try {
    const noKeyRes = await fetch(`${baseUrl}/api/execute`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        language: "python",
        code: "print('hi')",
      }),
    });
    assert.equal(noKeyRes.status, 503);
    const noKeyBody = await noKeyRes.json();
    assert.match(noKeyBody.error, /ONLINECOMPILER_API_KEY/i);
  } finally {
    process.env.ONLINECOMPILER_API_KEY = prevKey || "";
  }

  // Editor execution succeeds & rate limit triggers 429 on 4th request
  for (let i = 0; i < 3; i++) {
    const okRes = await fetch(`${mockBaseUrl}/api/execute`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${owner.token}`,
      },
      body: JSON.stringify({
        roomId: room.id,
        language: "python",
        code: "print(42)",
        stdin: "input",
      }),
    });
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.exitCode, 0);
    assert.match(okBody.stdout, /ran python/);
  }

  const rateLimited = await fetch(`${mockBaseUrl}/api/execute`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${owner.token}`,
    },
    body: JSON.stringify({
      roomId: room.id,
      language: "python",
      code: "print(42)",
    }),
  });
  assert.equal(rateLimited.status, 429);
});
