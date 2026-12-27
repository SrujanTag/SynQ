import fs from "node:fs";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain } from "electron";
import archiver from "archiver";
import {
  createFolderWatcher,
  createProjectEntry,
  deleteProjectEntry,
  readProjectFile,
  renameProjectEntry,
  safeResolvePath,
  scanFolderTree,
  writeProjectFile,
} from "./fsSandbox.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_ZIP_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per file cap for ZIP exports

let mainWindow = null;
let activeRootDir = null;
let activeWatcher = null;

async function stopWatcher() {
  if (activeWatcher) {
    try {
      await activeWatcher.close();
    } catch {
      // ignore
    }
    activeWatcher = null;
  }
}

function getFolderInfo() {
  if (!activeRootDir) return null;
  return {
    folderName: path.basename(activeRootDir),
    tree: scanFolderTree(activeRootDir),
  };
}

function startWatcher(rootDir) {
  activeWatcher = createFolderWatcher(rootDir, (evt) => {
    if (!mainWindow || mainWindow.isDestroyed() || !activeRootDir) return;
    let content;
    if (evt.event === "add" || evt.event === "change") {
      try {
        const res = readProjectFile(activeRootDir, evt.path);
        if (typeof res.content === "string") {
          content = res.content;
        }
      } catch {
        // file may have vanished or be restricted
      }
    }
    mainWindow.webContents.send("synq:disk-event", {
      event: evt.event,
      path: evt.path,
      content,
      tree: scanFolderTree(activeRootDir),
    });
  });
}

async function resolveStartUrl() {
  if (process.env.SYNQ_APP_URL) {
    return process.env.SYNQ_APP_URL;
  }
  if (!app.isPackaged) {
    return "http://localhost:5173";
  }
  return null;
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: "#14161A",
    title: "SynQ",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const startUrl = await resolveStartUrl();
  if (startUrl) {
    await mainWindow.loadURL(startUrl);
  } else {
    const packagedIndex = path.join(process.resourcesPath, "client-dist", "index.html");
    const localDistIndex = path.join(__dirname, "..", "client", "dist", "index.html");
    const target = fs.existsSync(packagedIndex) ? packagedIndex : localDistIndex;
    await mainWindow.loadFile(target);
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
    stopWatcher();
  });
}

// IPC Handlers
ipcMain.handle("synq:pick-folder", async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Choose project folder to share in SynQ",
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths[0]) {
    return null;
  }
  await stopWatcher();
  activeRootDir = result.filePaths[0];
  startWatcher(activeRootDir);
  return getFolderInfo();
});

ipcMain.handle("synq:get-linked-folder", () => getFolderInfo());

ipcMain.handle("synq:unlink-folder", async () => {
  await stopWatcher();
  activeRootDir = null;
  return { ok: true };
});

ipcMain.handle("synq:rescan-tree", () => {
  if (!activeRootDir) return null;
  return getFolderInfo();
});

ipcMain.handle("synq:read-file", (_event, relPath) => {
  if (!activeRootDir) throw new Error("No folder is linked");
  return readProjectFile(activeRootDir, relPath);
});

ipcMain.handle("synq:write-file", (_event, { relPath, content }) => {
  if (!activeRootDir) throw new Error("No folder is linked");
  activeWatcher?.markSelfWrite(relPath);
  writeProjectFile(activeRootDir, relPath, content);
  return { ok: true };
});

ipcMain.handle("synq:create-entry", (_event, { relPath, type }) => {
  if (!activeRootDir) throw new Error("No folder is linked");
  activeWatcher?.markSelfWrite(relPath);
  createProjectEntry(activeRootDir, relPath, type);
  return { ok: true, tree: scanFolderTree(activeRootDir) };
});

ipcMain.handle("synq:rename-entry", (_event, { oldRel, newRel }) => {
  if (!activeRootDir) throw new Error("No folder is linked");
  activeWatcher?.markSelfWrite(oldRel);
  activeWatcher?.markSelfWrite(newRel);
  renameProjectEntry(activeRootDir, oldRel, newRel);
  return { ok: true, tree: scanFolderTree(activeRootDir) };
});

ipcMain.handle("synq:delete-entry", (_event, relPath) => {
  if (!activeRootDir) throw new Error("No folder is linked");
  activeWatcher?.markSelfWrite(relPath);
  deleteProjectEntry(activeRootDir, relPath);
  return { ok: true, tree: scanFolderTree(activeRootDir) };
});

const EXPORT_PATH_RE =
  /^\/api\/rooms\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/export\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateExportUploadUrl(uploadUrl, senderFrameUrl) {
  let parsed;
  try {
    parsed = new URL(uploadUrl);
  } catch {
    throw new Error("Invalid export upload URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Invalid export upload protocol");
  }
  if (!EXPORT_PATH_RE.test(parsed.pathname)) {
    throw new Error("Upload URL does not match SynQ export endpoint");
  }

  const allowedOrigins = new Set(["http://localhost:5000", "http://localhost:5173"]);
  if (process.env.SYNQ_API_URL) {
    try {
      allowedOrigins.add(new URL(process.env.SYNQ_API_URL).origin);
    } catch {
      // ignore invalid env
    }
  }
  if (senderFrameUrl) {
    try {
      const senderOrigin = new URL(senderFrameUrl).origin;
      if (senderOrigin && senderOrigin !== "null") {
        allowedOrigins.add(senderOrigin);
      }
    } catch {
      // ignore
    }
  }
  if (!allowedOrigins.has(parsed.origin)) {
    throw new Error("Upload URL origin is not trusted");
  }
  return parsed.toString();
}

ipcMain.handle("synq:upload-zip", async (event, { uploadUrl, token }) => {
  if (!activeRootDir) throw new Error("No folder is linked");
  if (!uploadUrl || !token) throw new Error("Missing upload parameters");

  const safeUrl = validateExportUploadUrl(uploadUrl, event.senderFrame?.url);
  const root = activeRootDir;
  const tree = scanFolderTree(root);
  const archive = archiver("zip", { zlib: { level: 6 } });
  const passThrough = new PassThrough();

  archive.on("error", (err) => {
    passThrough.destroy(err);
  });

  archive.pipe(passThrough);

  const uploadPromise = fetch(safeUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/zip",
    },
    body: Readable.toWeb(passThrough),
    duplex: "half",
  });

  for (const [relPath, meta] of Object.entries(tree)) {
    if (meta.type !== "file") continue;
    if (typeof meta.size === "number" && meta.size > MAX_ZIP_FILE_BYTES) continue;
    try {
      const absPath = safeResolvePath(root, relPath);
      archive.file(absPath, { name: relPath });
    } catch {
      // skip restricted or missing files
    }
  }

  const finalizePromise = archive.finalize();
  const [res] = await Promise.all([uploadPromise, finalizePromise]);
  if (!res.ok) {
    throw new Error(`Project upload failed (HTTP ${res.status})`);
  }
  return { ok: true };
});

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  stopWatcher();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
