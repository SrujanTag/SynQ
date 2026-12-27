import fs from "node:fs";
import path from "node:path";
import chokidar from "chokidar";

const MAX_TREE_ENTRIES = 2500;
const MAX_EDITABLE_BYTES = 1024 * 1024; // 1 MB
const BINARY_CHECK_BYTES = 8192;

const IGNORED_NAMES = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".cache",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  ".idea",
  ".superpowers",
  ".DS_Store",
  "Thumbs.db",
]);

const ALLOWED_ENV_TEMPLATES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
]);

export function toPosixPath(relPath) {
  return String(relPath || "")
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
}

export function isIgnoredSegment(segment) {
  if (!segment) return false;
  if (IGNORED_NAMES.has(segment)) return true;
  const lower = segment.toLowerCase();
  if (lower === ".env" || lower.startsWith(".env.")) {
    return !ALLOWED_ENV_TEMPLATES.has(lower);
  }
  return false;
}

function isInsideRoot(targetPath, rootPath) {
  const normTarget = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
  const normRoot = process.platform === "win32" ? rootPath.toLowerCase() : rootPath;
  const sep = path.sep;
  return normTarget === normRoot || normTarget.startsWith(normRoot + sep);
}

function assertStrictlyInsideRoot(targetPath, rootPath) {
  const normTarget = process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
  const normRoot = process.platform === "win32" ? rootPath.toLowerCase() : rootPath;
  if (!normTarget.startsWith(normRoot + path.sep)) {
    throw new Error("Path escapes the linked project folder");
  }
}

export function safeResolvePath(rootDir, relPath) {
  if (typeof rootDir !== "string" || !rootDir.trim()) {
    throw new Error("No project folder is linked");
  }
  if (typeof relPath !== "string" || !relPath.trim()) {
    throw new Error("File path is required");
  }
  if (relPath.includes("\0")) {
    throw new Error("Invalid file path");
  }
  if (
    path.isAbsolute(relPath) ||
    /^[a-zA-Z]:/.test(relPath) ||
    relPath.startsWith("/") ||
    relPath.startsWith("\\")
  ) {
    throw new Error("Absolute paths are not allowed");
  }

  const normalized = toPosixPath(relPath);
  if (!normalized) {
    throw new Error("Invalid file path");
  }

  const segments = normalized.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error("Path traversal is not allowed");
    }
    if (isIgnoredSegment(seg)) {
      throw new Error(`Access to "${seg}" is restricted`);
    }
  }

  const realRoot = fs.realpathSync(rootDir);
  const candidate = path.resolve(realRoot, ...segments);
  assertStrictlyInsideRoot(candidate, realRoot);

  // Verify the deepest existing ancestor stays inside realRoot (blocks symlink/junction escapes)
  let probe = candidate;
  while (!fs.existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }

  if (fs.existsSync(probe)) {
    const realProbe = fs.realpathSync(probe);
    if (!isInsideRoot(realProbe, realRoot)) {
      throw new Error("Symlink escapes the linked project folder");
    }
    if (probe === candidate) {
      assertStrictlyInsideRoot(realProbe, realRoot);
    }
  }

  return candidate;
}

export function scanFolderTree(rootDir) {
  const realRoot = fs.realpathSync(rootDir);
  const tree = {};
  let count = 0;

  function walk(absDir, relPrefix) {
    if (count >= MAX_TREE_ENTRIES) return;
    let entries;
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (count >= MAX_TREE_ENTRIES) break;
      if (isIgnoredSegment(entry.name)) continue;

      const fullPath = path.join(absDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

      // Skip symlinks that resolve outside realRoot
      let stat;
      try {
        const realEntry = fs.realpathSync(fullPath);
        if (!isInsideRoot(realEntry, realRoot)) continue;
        stat = fs.statSync(realEntry);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        tree[relPath] = { type: "dir" };
        count += 1;
        walk(fullPath, relPath);
      } else if (stat.isFile()) {
        tree[relPath] = { type: "file", size: stat.size };
        count += 1;
      }
    }
  }

  walk(realRoot, "");
  return tree;
}

export function readProjectFile(rootDir, relPath) {
  const absPath = safeResolvePath(rootDir, relPath);
  const stat = fs.statSync(absPath);
  if (!stat.isFile()) {
    throw new Error("Target path is not a file");
  }
  if (stat.size > MAX_EDITABLE_BYTES) {
    return { tooLarge: true, size: stat.size };
  }

  const buf = fs.readFileSync(absPath);
  const sampleLen = Math.min(buf.length, BINARY_CHECK_BYTES);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) {
      return { binary: true };
    }
  }
  return { content: buf.toString("utf8") };
}

export function writeProjectFile(rootDir, relPath, content) {
  const absPath = safeResolvePath(rootDir, relPath);
  const parent = path.dirname(absPath);
  fs.mkdirSync(parent, { recursive: true });
  fs.writeFileSync(absPath, String(content ?? ""), "utf8");
}

export function createProjectEntry(rootDir, relPath, type) {
  const absPath = safeResolvePath(rootDir, relPath);
  if (type === "dir") {
    fs.mkdirSync(absPath, { recursive: true });
    return;
  }
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  if (!fs.existsSync(absPath)) {
    fs.writeFileSync(absPath, "", "utf8");
  }
}

export function renameProjectEntry(rootDir, oldRel, newRel) {
  const oldAbs = safeResolvePath(rootDir, oldRel);
  const newAbs = safeResolvePath(rootDir, newRel);
  if (!fs.existsSync(oldAbs)) {
    throw new Error("Source file or folder does not exist");
  }
  fs.mkdirSync(path.dirname(newAbs), { recursive: true });
  fs.renameSync(oldAbs, newAbs);
}

export function deleteProjectEntry(rootDir, relPath) {
  const absPath = safeResolvePath(rootDir, relPath);
  if (!fs.existsSync(absPath)) return;
  fs.rmSync(absPath, { recursive: true, force: true });
}

export function createFolderWatcher(rootDir, onEvent) {
  const realRoot = fs.realpathSync(rootDir);
  const selfWrites = new Map();

  function markSelfWrite(relPath, ttlMs = 1200) {
    const key = toPosixPath(relPath);
    if (!key) return;
    selfWrites.set(key, Date.now() + ttlMs);
  }

  function isSuppressed(relPath) {
    const exp = selfWrites.get(relPath);
    if (!exp) return false;
    if (Date.now() < exp) return true;
    selfWrites.delete(relPath);
    return false;
  }

  const watcher = chokidar.watch(realRoot, {
    ignoreInitial: true,
    awaitWriteFinish: {
      stabilityThreshold: 120,
      pollInterval: 40,
    },
    ignored(targetPath) {
      const rel = path.relative(realRoot, targetPath);
      if (!rel || rel.startsWith("..")) return false;
      return toPosixPath(rel).split("/").some(isIgnoredSegment);
    },
  });

  function emit(eventName, targetPath) {
    const rel = toPosixPath(path.relative(realRoot, targetPath));
    if (!rel || rel.startsWith("..")) return;
    if (rel.split("/").some(isIgnoredSegment)) return;
    try {
      safeResolvePath(realRoot, rel);
    } catch {
      return;
    }
    if (isSuppressed(rel)) return;
    onEvent({ event: eventName, path: rel });
  }

  watcher.on("add", (p) => emit("add", p));
  watcher.on("change", (p) => emit("change", p));
  watcher.on("unlink", (p) => emit("unlink", p));
  watcher.on("addDir", (p) => emit("addDir", p));
  watcher.on("unlinkDir", (p) => emit("unlinkDir", p));

  return {
    markSelfWrite,
    close: () => watcher.close(),
  };
}
