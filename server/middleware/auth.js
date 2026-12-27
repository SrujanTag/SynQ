import jwt from "jsonwebtoken";

function getJwtSecret() {
  const secret = (process.env.JWT_SECRET || "").trim();
  if (!secret) {
    throw new Error("JWT_SECRET environment variable is required");
  }
  return secret;
}

export function signToken(user) {
  return jwt.sign(
    { id: user.id, username: user.username, email: user.email },
    getJwtSecret(),
    { expiresIn: "7d" }
  );
}

export function verifyToken(token) {
  if (!token || typeof token !== "string") return null;
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (!decoded || typeof decoded !== "object" || !decoded.id) return null;
    return {
      id: Number(decoded.id),
      username: decoded.username,
      email: decoded.email,
    };
  } catch {
    return null;
  }
}

export function extractBearerToken(req) {
  const header = req.headers?.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  return header.slice(7).trim();
}

export function optionalAuth(req, _res, next) {
  const token = extractBearerToken(req);
  req.user = token ? verifyToken(token) : null;
  next();
}

export function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  const user = token ? verifyToken(token) : null;
  if (!user) {
    return res.status(401).json({ error: "Authentication required" });
  }
  req.user = user;
  next();
}
