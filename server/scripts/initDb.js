import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });

const { Client } = pg;
const sslOption =
  process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined;

async function ensureDatabaseExists(databaseUrl) {
  const parsed = new URL(databaseUrl);
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!dbName || !/^[a-zA-Z0-9_]+$/.test(dbName)) {
    throw new Error(`Invalid database name in DATABASE_URL: "${dbName}"`);
  }

  const adminUrl = new URL(databaseUrl);
  adminUrl.pathname = "/postgres";

  const adminClient = new Client({
    connectionString: adminUrl.toString(),
    ssl: sslOption,
  });
  await adminClient.connect();
  try {
    const existing = await adminClient.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [dbName]
    );
    if (existing.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${dbName}"`);
      console.log(`Created database "${dbName}".`);
    } else {
      console.log(`Database "${dbName}" already exists.`);
    }
  } finally {
    await adminClient.end();
  }
}

async function applySchema(databaseUrl) {
  const schemaPath = path.join(__dirname, "..", "schema.sql");
  const sql = fs.readFileSync(schemaPath, "utf8");
  const client = new Client({ connectionString: databaseUrl, ssl: sslOption });
  await client.connect();
  try {
    await client.query(sql);
    console.log("Applied schema.sql successfully.");
  } finally {
    await client.end();
  }
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set in server/.env");
  }
  await ensureDatabaseExists(databaseUrl);
  await applySchema(databaseUrl);
}

main().catch((err) => {
  console.error("Database initialization failed:", err);
  process.exit(1);
});
