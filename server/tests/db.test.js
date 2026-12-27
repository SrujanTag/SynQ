import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { pool } from "../db.js";
import { createApp } from "../app.js";

test.after(async () => {
  await pool.end();
});

test("GET /api/health returns ok and required tables exist", async () => {
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();

  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { status: "ok", db: "connected" });

    const tables = await pool.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"
    );
    const names = tables.rows.map((r) => r.table_name);
    for (const expected of ["users", "rooms", "room_members", "room_snapshots"]) {
      assert.ok(names.includes(expected), `missing table ${expected}`);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
