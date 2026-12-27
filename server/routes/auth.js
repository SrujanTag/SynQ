import { Router } from "express";
import bcrypt from "bcryptjs";
import { pool } from "../db.js";
import { requireAuth, signToken } from "../middleware/auth.js";

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post("/register", async (req, res, next) => {
  try {
    const rawUsername = String(req.body?.username || "").trim();
    const rawEmail = String(req.body?.email || "").trim().toLowerCase();
    const password = String(req.body?.password || "");

    if (rawUsername.length < 2 || rawUsername.length > 50) {
      return res
        .status(400)
        .json({ error: "Username must be between 2 and 50 characters" });
    }
    if (!EMAIL_RE.test(rawEmail) || rawEmail.length > 100) {
      return res.status(400).json({ error: "Please provide a valid email" });
    }
    if (password.length < 6) {
      return res
        .status(400)
        .json({ error: "Password must be at least 6 characters" });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const { rows } = await pool.query(
      `INSERT INTO users (username, email, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, username, email, created_at`,
      [rawUsername, rawEmail, passwordHash]
    );

    const user = rows[0];
    const token = signToken(user);
    return res.status(201).json({ token, user });
  } catch (err) {
    if (err?.code === "23505") {
      return res
        .status(409)
        .json({ error: "Username or email is already registered" });
    }
    return next(err);
  }
});

router.post("/login", async (req, res, next) => {
  try {
    const identifier = String(req.body?.email || req.body?.identifier || "")
      .trim()
      .toLowerCase();
    const password = String(req.body?.password || "");

    if (!identifier || !password) {
      return res
        .status(400)
        .json({ error: "Email/username and password are required" });
    }

    const { rows } = await pool.query(
      `SELECT id, username, email, password_hash, created_at
       FROM users
       WHERE LOWER(email) = $1 OR LOWER(username) = $1
       LIMIT 1`,
      [identifier]
    );

    const record = rows[0];
    if (!record) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const valid = await bcrypt.compare(password, record.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Invalid credentials" });
    }

    const user = {
      id: record.id,
      username: record.username,
      email: record.email,
      created_at: record.created_at,
    };
    const token = signToken(user);
    return res.status(200).json({ token, user });
  } catch (err) {
    return next(err);
  }
});

router.get("/me", requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      "SELECT id, username, email, created_at FROM users WHERE id = $1",
      [req.user.id]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: "User no longer exists" });
    }
    return res.status(200).json({ user: rows[0] });
  } catch (err) {
    return next(err);
  }
});

export default router;
