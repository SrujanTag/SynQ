import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  safeResolvePath,
  scanFolderTree,
  readProjectFile,
  writeProjectFile,
  createProjectEntry,
  renameProjectEntry,
  deleteProjectEntry,
  createFolderWatcher,
} from "../fsSandbox.js";

function makeTempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "synq-sandbox-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "synq-outside-"));
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.mkdirSync(path.join(root, "node_modules", "pkg"), { recursive: true });
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.writeFileSync(path.join(root, "src", "index.js"), "console.log('hi');\n");
  fs.writeFileSync(path.join(root, "README.md"), "# Demo\n");
  fs.writeFileSync(path.join(root, ".env"), "SECRET=supersecret\n");
  fs.writeFileSync(path.join(root, ".env.example"), "SECRET=\n");
  fs.writeFileSync(path.join(root, "node_modules", "pkg", "index.js"), "module.exports={}");
  fs.writeFileSync(path.join(root, ".git", "config"), "[core]");
  fs.writeFileSync(path.join(root, "image.bin"), Buffer.from([0x89, 0x50, 0x00, 0x01]));
  fs.writeFileSync(path.join(outside, "secret.txt"), "OUTSIDE_SECRET");
  return { root, outside };
}

test("safeResolvePath blocks traversal, absolute paths, secrets, ignored dirs, and symlink escapes", () => {
  const { root, outside } = makeTempProject();
  try {
    // Valid paths pass
    assert.ok(safeResolvePath(root, "src/index.js").endsWith(path.join("src", "index.js")));
    assert.ok(safeResolvePath(root, ".env.example").endsWith(".env.example"));

    // Traversal & absolute paths rejected
    assert.throws(() => safeResolvePath(root, "../secret.txt"));
    assert.throws(() => safeResolvePath(root, "src/../../secret.txt"));
    assert.throws(() => safeResolvePath(root, "/etc/passwd"));
    assert.throws(() => safeResolvePath(root, "C:\\Windows\\win.ini"));
    assert.throws(() => safeResolvePath(root, "src/bad\0.js"));

    // Secrets & ignored dirs rejected
    assert.throws(() => safeResolvePath(root, ".env"));
    assert.throws(() => safeResolvePath(root, ".env.local"));
    assert.throws(() => safeResolvePath(root, ".git/config"));
    assert.throws(() => safeResolvePath(root, "node_modules/pkg/index.js"));

    // Symlink / junction pointing outside root rejected
    const linkPath = path.join(root, "escape-link");
    try {
      fs.symlinkSync(outside, linkPath, process.platform === "win32" ? "junction" : "dir");
      assert.throws(() => safeResolvePath(root, "escape-link/secret.txt"));
    } catch (err) {
      if (err.code !== "EPERM" && err.code !== "EACCES") {
        throw err;
      }
    }

    // Case-variant ignored names & Win32 trailing spaces rejected
    assert.throws(() => safeResolvePath(root, ".GIT/config"));
    assert.throws(() => safeResolvePath(root, "NODE_MODULES/pkg/index.js"));
    assert.throws(() => safeResolvePath(root, ".env "));

    // In-root symlink pointing to restricted .env must be rejected
    const envLink = path.join(root, "sneaky-env");
    try {
      fs.symlinkSync(path.join(root, ".env"), envLink, "file");
      assert.throws(() => safeResolvePath(root, "sneaky-env"));
    } catch (err) {
      if (err.code !== "EPERM" && err.code !== "EACCES") {
        throw err;
      }
    }

    // Dangling symlink pointing outside root must be rejected
    const danglingLink = path.join(root, "dangling-out.txt");
    try {
      fs.symlinkSync(path.join(outside, "created-via-dangling.txt"), danglingLink, "file");
      assert.throws(() => safeResolvePath(root, "dangling-out.txt"));
    } catch (err) {
      if (err.code !== "EPERM" && err.code !== "EACCES") {
        throw err;
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("scanFolderTree skips ignored folders and .env secrets, and CRUD + binary check work safely", () => {
  const { root, outside } = makeTempProject();
  try {
    const tree = scanFolderTree(root);
    assert.ok(tree["src"]?.type === "dir");
    assert.ok(tree["src/index.js"]?.type === "file");
    assert.ok(tree[".env.example"]?.type === "file");
    assert.equal(tree[".env"], undefined);
    assert.equal(tree[".git"], undefined);
    assert.equal(tree["node_modules"], undefined);

    // Binary detection
    assert.deepEqual(readProjectFile(root, "image.bin"), { binary: true });
    assert.equal(readProjectFile(root, "src/index.js").content, "console.log('hi');\n");

    // Create, write, rename, delete
    createProjectEntry(root, "src/utils", "dir");
    createProjectEntry(root, "src/utils/math.js", "file");
    writeProjectFile(root, "src/utils/math.js", "export const add = (a, b) => a + b;");
    assert.equal(
      readProjectFile(root, "src/utils/math.js").content,
      "export const add = (a, b) => a + b;"
    );
    renameProjectEntry(root, "src/utils/math.js", "src/utils/calc.js");
    assert.equal(
      readProjectFile(root, "src/utils/calc.js").content,
      "export const add = (a, b) => a + b;"
    );
    deleteProjectEntry(root, "src/utils");
    assert.equal(fs.existsSync(path.join(root, "src", "utils")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("createFolderWatcher suppresses self-write echo events and reports external edits", async () => {
  const { root, outside } = makeTempProject();
  const events = [];
  const watcher = createFolderWatcher(root, (evt) => events.push(evt));

  try {
    // Allow chokidar initial readiness
    await new Promise((r) => setTimeout(r, 350));

    // Self-write must be suppressed
    watcher.markSelfWrite("src/index.js", 1200);
    writeProjectFile(root, "src/index.js", "console.log('self write');");
    await new Promise((r) => setTimeout(r, 350));
    assert.equal(
      events.some((e) => e.path === "src/index.js" && e.event === "change"),
      false
    );

    // Genuine external edit after TTL fires event
    await new Promise((r) => setTimeout(r, 950));
    fs.writeFileSync(path.join(root, "src", "index.js"), "console.log('external edit');");
    for (let i = 0; i < 40; i++) {
      if (events.some((e) => e.path === "src/index.js" && e.event === "change")) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(events.some((e) => e.path === "src/index.js" && e.event === "change"));
  } finally {
    await watcher.close();
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
