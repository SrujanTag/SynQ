import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { pool } from "../db.js";
import { createApp } from "../app.js";

const unique = Date.now().toString(36);
const testEmail = `auth_${unique}@synq.dev`;
const testUsername = `auth_user_${unique}`;

let server;
let baseUrl;

test.before(async () => {
  server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  await pool.query("DELETE FROM users WHERE email = $1", [testEmail]);
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test("POST /api/auth/register creates user, rejects duplicates, and supports login + /me", async () => {
  // Register
  const regRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: testUsername,
      email: testEmail.toUpperCase(),
      password: "password123",
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.ok(regBody.token, "expected JWT token");
  assert.equal(regBody.user.username, testUsername);
  assert.equal(regBody.user.email, testEmail);
  assert.equal(regBody.user.password_hash, undefined);

  // Duplicate rejected with 409
  const dupRes = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: testUsername,
      email: testEmail,
      password: "password123",
    }),
  });
  assert.equal(dupRes.status, 409);

  // Login with wrong password -> 401
  const badLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: "wrongpassword" }),
  });
  assert.equal(badLogin.status, 401);

  // Login with valid password -> 200
  const goodLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: testEmail, password: "password123" }),
  });
  assert.equal(goodLogin.status, 200);
  const loginBody = await goodLogin.json();
  assert.ok(loginBody.token);

  // GET /api/auth/me without token -> 401
  const noAuth = await fetch(`${baseUrl}/api/auth/me`);
  assert.equal(noAuth.status, 401);

  // GET /api/auth/me with valid Bearer token -> 200
  const meRes = await fetch(`${baseUrl}/api/auth/me`, {
    headers: { Authorization: `Bearer ${loginBody.token}` },
  });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  assert.equal(meBody.user.username, testUsername);
  assert.equal(meBody.user.email, testEmail);
});
