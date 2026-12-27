# SynQ — Desktop Host Live Share & Multi-File IDE Design

**Date:** 2026-12-27
**Repository:** `https://github.com/SrujanTag/SynQ.git`
**Builds on:** [2026-12-27-synq-design.md](./2026-12-27-synq-design.md)

---

## 1. Intent & Why

Upgrade **SynQ** from a single-file browser editor into an installable **Desktop Host Live Share + Rooms Dashboard collaborative workspace**:
- Users sign in first on a dedicated **Login page** and manage their rooms on a **Rooms Dashboard** (list owned & shared rooms, create, open, rename, delete, and manage sharing permissions).
- The **Room Creator (Host)** runs the **SynQ Desktop App (Electron)** and links a real local project folder on their laptop—no slow full-repo cloning or DB file storage.
- **Collaborators** join from **either a web browser (instant, zero install) or the Desktop App**, immediately see the folder/file tree, open files on demand in a **multi-tab Monaco IDE** with live colored cursors, edit directly onto the Host's disk (jailed strictly to the linked folder), run code via OnlineCompiler.io, and click **Download Project (.zip)** whenever they want their own local copy.
- When the Host closes the app or disconnects, the room immediately goes **Offline** until the Host reconnects.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- **Auth-first Dashboard (`/` + `/login`):** Login/Register screen redirecting to a Rooms Dashboard showing `My rooms` and `Shared with me`, live `Host online` / `Offline` status, and Rename / Delete / Permissions controls.
- **Granular Room Access:** Support `none` (Private / Invited Only), `viewer` (Anyone with link can view), and `editor` (Anyone with link can edit) plus per-user `room_members` overrides (add, update, remove).
- **Electron Desktop Host (`electron/`):** Native OS folder picker, strict path-jailed local FS sandbox (`fsSandbox.js`), `chokidar` disk watcher with echo suppression, on-demand file streaming, direct disk write-back, and streaming `.zip` export.
- **Multi-File IDE (`client/`):** Nested collapsible File Explorer, create/rename/delete files & folders, multi-tab editor bar, file-extension Monaco language detection, per-file Yjs `Y.Text` + Awareness (`activeFile`), `Host offline` gate, and 1-click **Download Project (.zip)**.
- **Zero-Persistence Host Live Share:** Source code lives strictly on the Host's laptop; server relays Yjs binary diffs, Awareness, and control RPC frames without storing project source files in PostgreSQL.

### Non-Goals
- Remote interactive shell / arbitrary terminal execution on the Host's PC (kept out for host safety; code execution continues via OnlineCompiler.io sandbox).
- Offline file editing when the Host is disconnected.
- Binary file editing (images, PDFs, executables are listed or skipped with a clean "Binary file cannot be edited" notice).

### Anti-Goals
- **Never allow path traversal outside the Host's linked folder** (reject `..`, absolute paths, drive prefixes, null bytes, symlinks escaping root, `.git`, `node_modules`, `.env*` except `.env.example`).
- **Never expose the Host's full OS file path** (only send the root folder basename like `my-project` and relative POSIX paths like `src/App.jsx`).
- **Never store Host source code in PostgreSQL** when the Host terminates the session.

---

## 3. Architecture & Data Flow

```text
[ Host: Electron Desktop App ]                  [ Collaborator: Browser or Electron ]
  Local Folder (jailed fsSandbox)                 File Explorer + Tabs + Monaco
  chokidar watcher + direct disk write-back       On-demand file open + Download .zip
               |                                                |
               +===== WSS /ws/<roomId>?token=... (Yjs + RPC) ===+
                                       |
               +-----------------------v------------------------+
               |  Node.js Unified Server (single PORT, 5000)    |
               |  - REST: /api/auth, /api/rooms (+delete/share),|
               |          /api/rooms/:id/export/:exportId,      |
               |          /api/execute (OnlineCompiler.io)      |
               |  - WS: Yjs v13 Sync (0), Awareness (1),        |
               |        Host Control RPC JSON (100)             |
               |  - Ephemeral in-memory RoomDoc (clears on host |
               |    disconnect -> room goes Offline)            |
               +-----------------------+------------------------+
                                       |
                                  PostgreSQL 19
                        (users, rooms metadata, room_members)
```

### Key Protocol & Schema Decisions
1. **Database (`server/schema.sql`):**
   - `rooms.default_role` allows `'none' | 'viewer' | 'editor'`.
   - `rooms.host_folder_name VARCHAR(255)` stores optional display name of the linked folder.
   - `DELETE /api/rooms/:id` (owner only) deletes room and closes all sockets with WS code `4002` (`room-deleted`).
   - `DELETE /api/rooms/:id/members/:userId` (owner only) revokes member access and closes their sockets with WS code `4001`.
   - `GET /api/rooms` returns `{ rooms, ownedRooms, sharedRooms }` with live `hostOnline` boolean.
2. **Yjs Multi-File Document Layout (Ephemeral per Live Session):**
   - `doc.getMap("meta")`: `hostOnline`, `hostName`, `folderName`, `lastRun`.
   - `doc.getMap("tree")`: `relPath -> { type: "file" | "dir", size?: number }`.
   - `doc.getMap("files")`: `relPath -> Y.Text` (populated lazily on `file:request`).
   - Awareness `user`: `{ name, color, role, activeFile }`.
3. **WS Control RPC (`messageType = 100`, UTF-8 JSON):**
   - Uses `messageType = 100` (with `lib0` `varString` JSON payload) to register cleanly on `y-websocket`'s built-in `provider.messageHandlers[100]` without colliding with `messageAuth = 2`.
   - `host:register` (owner only) — marks host online, populates `yTree` and `yMeta`.
   - `host:tree-sync` (host socket only) — keeps `yTree` synced on disk changes.
   - `file:request` (any allowed participant) — relayed to host, which reads from disk and populates `yFiles.set(path, new Y.Text(content))`.
   - `fs:create` / `fs:rename` / `fs:delete` (editors/owner only — dropped server-side for viewers) — relayed to host, executed in `fsSandbox`, updates `yTree`/`yFiles`.
   - `project:zip-request` -> server creates short-lived export rendezvous token -> host streams `archiver('zip')` to `POST /api/rooms/:id/export/:exportId` -> server pipes stream directly to collaborator's `GET /api/rooms/:id/export` (`Content-Disposition: attachment; filename="<folder>.zip"`).
4. **Ignore Rules (Default Filter):**
   - Auto-skips `node_modules`, `.git`, `dist`, `build`, `.next`, `.cache`, `target`, `__pycache__`, `.venv`, `venv`, `.idea`, `.superpowers`, `.DS_Store`, `Thumbs.db`, editable text > 1 MB, zip export files > 5 MB, and `.env*` secret files (while allowing `.env.example`).
