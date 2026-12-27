# SynQ v2 (Desktop Host Live Share & Multi-File IDE) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade SynQ into an Electron Desktop Host + Browser/Desktop Collaborator Live Share IDE with a Login-first Google Drive–style Rooms Dashboard, VS Code–style multi-file explorer and tabs, on-demand file streaming directly from the Host's local folder, direct disk write-back, room offline-on-host-exit lifecycle, and 1-click `.zip` project download.

**Architecture:** The unified single-port Express + Yjs v13 WebSocket server manages JWT accounts, Drive-style room permissions (`none`/`viewer`/`editor` + per-user `room_members`), ephemeral in-memory multi-file `Y.Doc` sessions (`tree` + lazy `files` + `meta`), a JSON Host RPC control channel (`messageType = 2`), and a streaming HTTP ZIP export relay. The Electron desktop wrapper (`electron/`) exposes a strict path-jailed local filesystem bridge (`fsSandbox.js`) + `chokidar` watcher + `archiver` ZIP streamer to the exact same React + Monaco frontend (`client/`), allowing the Creator to host from the Desktop App while Collaborators join from either Browser or Desktop App.

**Tech Stack:** Electron 34 + `electron-builder`, `chokidar`, `archiver`, React 19 + Vite 6 + Tailwind CSS v4, `@monaco-editor/react`, `yjs@13`, `y-monaco`, `y-websocket`, Node.js 24 (ESM), Express, `ws`, `y-protocols`, `lib0`, PostgreSQL 19 (`pg`), OnlineCompiler.io, `node:test`.

**Spec:** [docs/superpowers/specs/2026-12-27-synq-v2-desktop-liveshare-design.md](../specs/2026-12-27-synq-v2-desktop-liveshare-design.md)

## Global Constraints

- Single exposed backend port (`PORT`, default `5000`) serving REST, streaming ZIP export, and WS `/ws/:roomId`.
- Source files in Host Live Share rooms are **ephemeral** — never stored in PostgreSQL; when the Host disconnects, the room immediately marks `hostOnline = false` and clears in-memory file contents.
- Strict path-jail in `electron/fsSandbox.js`: reject `..`, absolute paths, drive prefixes, null bytes, symlinks resolving outside `rootPath`, `.git`, `node_modules`, and `.env*` files.
- Never expose the Host's absolute OS path to server or collaborators (only folder basename + relative POSIX paths).
- Server-side RBAC: `default_role = 'none'` returns `403` to non-members; `viewer` sockets cannot send Yjs writes OR `fs:create`/`fs:rename`/`fs:delete` RPC frames; only `isOwner` can send `host:register`.
- Git commits follow humanized conventional format (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`) pushed to `https://github.com/SrujanTag/SynQ.git`.

## Review Focus

1. **Path traversal & symlink escape on the Host's PC (`../../Windows/win.ini`, symlink pointing outside folder, `.env` leak):** `electron/fsSandbox.js` must canonicalize via `fs.realpathSync` and reject any path outside `rootPath` or matching sensitive ignore patterns (`.git`, `node_modules`, `.env*`). *(Pinned in Task 4)*
2. **Host crash / abrupt disconnect while collaborators are editing:** Server must detect Host WS close, clear `roomHosts`, set `hostOnline = false`, purge in-memory `yFiles`/`yTree`, reject pending `export` streams cleanly, and transition collaborators to the `Host is offline` screen without hanging. *(Pinned in Task 2 & Task 7)*
3. **Private room (`default_role = 'none'`) access enforcement & member revocation:** Uninvited users must get HTTP `403` on REST (`GET /rooms/:id`, `/export`, `/execute`) and WS `403` on upgrade; revoking a member via `DELETE /api/rooms/:id/members/:userId` must immediately close their open WS with code `4001`. *(Pinned in Task 1 & Task 2)*
4. **Viewer forging `fs:create` / `fs:delete` / `host:register` RPC frames over WebSocket:** Server must check `access.role === 'editor'` for FS mutations and `access.isOwner` for `host:register`, dropping unauthorized frames before forwarding to the Host. *(Pinned in Task 2)*
5. **Echo loop between Host disk write-back and `chokidar` file watcher:** Writing a collaborator's Yjs edit to the Host's disk triggers `chokidar`'s `change` event; Host must suppress self-writes for that path briefly (or compare content hash) so it never double-applies or ping-pongs edits back into Yjs. *(Pinned in Task 4)*

---

## File Structure

- `server/schema.sql` — Expand `rooms.default_role` CHECK to `('none','viewer','editor')` and add `host_folder_name VARCHAR(255)` (idempotent migration block).
- `server/services/permissions.js` — Support `default_role = 'none'` returning `role: 'none'`.
- `server/routes/rooms.js` — `GET /` (`ownedRooms` + `sharedRooms` + `hostOnline`), `DELETE /:id` (WS `4002`), `DELETE /:id/members/:userId` (WS `4001`), `POST/GET /:id/export/:exportId` streaming ZIP relay.
- `server/wsServer.js` — Add `MESSAGE_RPC = 2` Host Live Share relay (`host:register`, `file:request`, `fs:create`, `fs:rename`, `fs:delete`, `project:zip-request`), `isHostOnline(roomId)`, host-disconnect offline teardown, `notifyRoomDeleted(roomId)` (`4002`), and `requestHostZip(roomId, exportId)`.
- `electron/package.json` — Electron app + `electron-builder` Windows NSIS config + `chokidar` + `archiver`.
- `electron/fsSandbox.js` — Path-jailed local folder tree scanner, safe read/write/create/rename/delete, ignore rules (`.git`, `node_modules`, `.env*`, binaries), and `chokidar` echo-suppressed watcher.
- `electron/preload.js` — Safe `contextBridge.exposeInMainWorld("synqDesktop", ...)` API.
- `electron/main.js` — BrowserWindow loading Vite dev URL or built `client/dist/index.html`, IPC handlers wired to `fsSandbox.js`, and streaming `archiver` ZIP upload.
- `client/src/pages/Login.jsx` — Dedicated auth-first Sign In / Register screen redirecting to `/` (or `?next=`).
- `client/src/pages/Dashboard.jsx` — Google Drive–style Rooms Dashboard (`My Rooms`, `Shared With Me`, live `Host Online`/`Offline` pill, `+ New Room`, Rename, Delete, Share/Permissions modal).
- `client/src/components/ShareModal.jsx` — Drive-style Share dialog (`Private` / `Anyone can view` / `Anyone can edit`, add/change/remove users by username or email, Copy Invite Link).
- `client/src/components/FileExplorer.jsx` — VS Code collapsible nested folder/file tree with New File / New Folder / Rename / Delete, active collaborator file badges, and Download Project (.zip).
- `client/src/components/EditorTabs.jsx` — VS Code open-file tab strip with language badges and close buttons.
- `client/src/pages/Room.jsx` + `client/src/components/CodeEditor.jsx` — Multi-file `Y.Map("files")` binding, on-demand `file:request` RPC, Electron Host folder linker + live disk write-back + `chokidar` sync, `Host Offline` view, and Download `.zip`.

---

### Task 1: Schema Migration & Drive-Style Room Management API (`DELETE`, Private Access, Shared Rooms)

**Files:**
- Modify: `server/schema.sql`
- Modify: `server/services/permissions.js`
- Modify: `server/routes/rooms.js`
- Modify: `server/routes/execute.js`
- Test: `server/tests/drive-rooms.test.js`

**Interfaces:**
- Produces:
  - `GET /api/rooms` → `200 { ownedRooms: [...], sharedRooms: [...] }` (each includes `hostOnline: boolean`)
  - `POST /api/rooms` → accepts `default_role: "none" | "viewer" | "editor"` (signed-in defaults to `"none"`; guest rooms still require `"editor"`)
  - `GET /api/rooms/:id` → `403` when `role === "none"`, else `200 { room, role, isOwner, hostOnline, members }`
  - `DELETE /api/rooms/:id` → owner only → `200 { deleted: true }`, calls `wsHooks?.notifyRoomDeleted(roomId)`
  - `DELETE /api/rooms/:id/members/:userId` → owner only → `200 { members }`, calls `wsHooks?.notifyRoleChange(roomId, userId)`

- [ ] **Step 1: Write failing tests in `server/tests/drive-rooms.test.js`**
  - Signed-in owner creates private room (`default_role: "none"`); uninvited user gets `403` on `GET /api/rooms/:id`.
  - Owner adds member as `editor` → room appears in member's `GET /api/rooms` under `sharedRooms` with `role: "editor"`.
  - Owner revokes member via `DELETE /api/rooms/:id/members/:userId` → member gets `403` again and `wsHooks.notifyRoleChange` fires (Review Focus #3).
  - Non-owner `DELETE /api/rooms/:id` gets `403`; owner `DELETE /api/rooms/:id` returns `200`, calls `wsHooks.notifyRoomDeleted`, and subsequent `GET /api/rooms/:id` returns `404`.

- [ ] **Step 2: Run `node --test tests/drive-rooms.test.js` to confirm RED failure**

- [ ] **Step 3: Update `schema.sql` (idempotent constraint update + `host_folder_name` column), `permissions.js`, `routes/rooms.js`, and run `npm run db:init`**

- [ ] **Step 4: Run full `npm test` in `server/` to verify all tests pass & commit**
  - Commit: `feat: add private rooms, shared list, room delete, and member revoke`

---

### Task 2: Host Live Share WebSocket RPC Relay, Ephemeral Offline Teardown & Private Guard

**Files:**
- Modify: `server/wsServer.js`
- Modify: `server/index.js`
- Test: `server/tests/liveshare-ws.test.js`

**Interfaces:**
- Consumes: `server/services/permissions.js` (`getRoomWithRole`)
- Produces:
  - `wsServer.js` hooks: adds `isHostOnline(roomId): boolean`, `notifyRoomDeleted(roomId)` (closes sockets with `4002`), `requestHostZip(roomId, exportId): boolean`
  - WS protocol `messageType = 2` (JSON RPC):
    - Client→Server: `host:register` (owner only), `file:request` (any member), `fs:create` / `fs:rename` / `fs:delete` (editors/owner only)
    - Server→Host: forwards `file:request`, `fs:*`, and `project:zip-request`
    - Host disconnect: clears `roomHosts`, sets `yMeta.set("hostOnline", false)`, clears `yFiles` and `yTree` (does NOT write source files to Postgres), and notifies room.

- [ ] **Step 1: Write failing tests in `server/tests/liveshare-ws.test.js`**
  - Private room (`default_role: "none"`) rejects uninvited WS upgrade with HTTP `403` (Review Focus #3).
  - Non-owner sending `host:register` RPC frame is rejected/ignored; owner sending `host:register` sets `isHostOnline(roomId) === true` and syncs `yMeta.hostOnline === true` + `yTree` to collaborators.
  - Collaborator sending `file:request` relays to Host; Viewer sending `fs:create` / `fs:delete` is dropped server-side; Editor sending `fs:create` relays to Host (Review Focus #4).
  - When Host WS closes, `isHostOnline(roomId)` immediately flips to `false`, `yMeta.get("hostOnline")` becomes `false`, `yFiles` and `yTree` are cleared, and `rooms.yjs_state` remains untouched/null (Review Focus #2).
  - `notifyRoomDeleted(roomId)` closes open collaborator sockets with WS code `4002`.

- [ ] **Step 2: Run `node --test tests/liveshare-ws.test.js` to confirm RED failure**

- [ ] **Step 3: Implement `MESSAGE_RPC = 2`, host tracking, RBAC RPC filtering, ephemeral offline teardown, and `4002` delete close in `server/wsServer.js` & wire hooks in `server/index.js`**

- [ ] **Step 4: Run full `npm test` in `server/` to verify pass & commit**
  - Commit: `feat: add host live-share rpc relay and offline teardown`

---

### Task 3: Streaming Project ZIP Export Relay (`/api/rooms/:id/export`)

**Files:**
- Modify: `server/routes/rooms.js`
- Test: `server/tests/export-zip.test.js`

**Interfaces:**
- Consumes: `wsHooks.isHostOnline(roomId)`, `wsHooks.requestHostZip(roomId, exportId)`
- Produces:
  - `GET /api/rooms/:id/export` (any authorized editor/viewer): checks host is online (else `503`), generates `exportId`, signals Host via `wsHooks.requestHostZip(roomId, exportId)`, waits (up to 15s) for Host's `POST /api/rooms/:id/export/:exportId`, and pipes the binary ZIP stream directly to the response with `Content-Type: application/zip`.
  - `POST /api/rooms/:id/export/:exportId` (owner only): pipes `req` stream directly into the waiting collaborator's response (zero server disk/DB storage).

- [ ] **Step 1: Write failing tests in `server/tests/export-zip.test.js`**
  - Requesting `GET /api/rooms/:id/export` when host is offline returns `503`.
  - Uninvited user on private room returns `403`.
  - When host is online and streams bytes to `POST /api/rooms/:id/export/:exportId`, collaborator's `GET /api/rooms/:id/export` receives the exact ZIP payload with `Content-Type: application/zip`.

- [ ] **Step 2: Run `node --test tests/export-zip.test.js` to confirm RED failure**

- [ ] **Step 3: Implement in-memory export rendezvous streamer in `server/routes/rooms.js`**

- [ ] **Step 4: Run full `npm test` in `server/` to verify pass & commit**
  - Commit: `feat: add streaming zip project download relay`

---

### Task 4: Electron Desktop Host Sandbox (`electron/fsSandbox.js`) with Path-Jail & Echo-Free Watcher

**Files:**
- Create: `electron/package.json`
- Create: `electron/fsSandbox.js`
- Test: `electron/tests/fsSandbox.test.js`

**Interfaces:**
- Produces:
  - `electron/fsSandbox.js`:
    - `export function safeResolvePath(rootDir: string, relPath: string): string` (throws on traversal, absolute path, null byte, ignored segments `.git`/`node_modules`/`.env*`, or symlink escape via `realpathSync`)
    - `export function scanFolderTree(rootDir: string): Record<string, { type: "file"|"dir", size?: number }>`
    - `export function readProjectFile(rootDir: string, relPath: string): { content: string } | { binary: true }`
    - `export function writeProjectFile(rootDir: string, relPath: string, content: string): void`
    - `export function createProjectEntry(rootDir: string, relPath: string, type: "file"|"dir"): void`
    - `export function renameProjectEntry(rootDir: string, oldRel: string, newRel: string): void`
    - `export function deleteProjectEntry(rootDir: string, relPath: string): void`
    - `export function createFolderWatcher(rootDir: string, onEvent: (evt) => void): { markSelfWrite(relPath), close() }`

- [ ] **Step 1: Initialize `electron/package.json` (`chokidar`, `archiver`, `electron`, `electron-builder`) and install dependencies**

- [ ] **Step 2: Write failing tests in `electron/tests/fsSandbox.test.js`**
  - `safeResolvePath` rejects `../secret.txt`, `/etc/passwd`, `C:\Windows\win.ini`, `.env`, `.env.local`, `.git/config`, `node_modules/pkg/index.js`, and symlinks pointing outside `rootDir` (Review Focus #1).
  - `scanFolderTree` scans nested folders/files cleanly while skipping `.git`, `node_modules`, `dist`, and `.env`.
  - `createProjectEntry`, `writeProjectFile`, `readProjectFile`, `renameProjectEntry`, `deleteProjectEntry` work safely on a temp project directory.
  - `createFolderWatcher` suppresses `change` callback right after `markSelfWrite(relPath)` (no echo loop — Review Focus #5), while firing on genuine external edits.

- [ ] **Step 3: Run `node --test tests/fsSandbox.test.js` inside `electron/` to confirm RED failure**

- [ ] **Step 4: Implement `electron/fsSandbox.js`, run `npm test` in `electron/` to verify GREEN & commit**
  - Commit: `feat: add path-jailed desktop filesystem sandbox and watcher`

---

### Task 5: Electron Main Process, Preload IPC Bridge & Installer Config (`electron/main.js`, `preload.js`)

**Files:**
- Create: `electron/preload.js`
- Create: `electron/main.js`
- Modify: `electron/package.json` (add `build` config for `electron-builder` Windows NSIS + `dev`/`start`/`dist` scripts)

**Interfaces:**
- Consumes: `electron/fsSandbox.js`
- Produces: `window.synqDesktop` bridge in renderer:
  - `{ isDesktop: true, pickFolder(), unlinkFolder(), readFile(relPath), writeFile(relPath, content), createEntry(relPath, type), renameEntry(oldRel, newRel), deleteEntry(relPath), uploadProjectZip(url, token), onDiskEvent(cb) }`

- [ ] **Step 1: Implement `electron/preload.js` with strict `contextBridge` API**
- [ ] **Step 2: Implement `electron/main.js`**
  - Creates `BrowserWindow` with `contextIsolation: true`, `nodeIntegration: false`, loads `http://localhost:5173` in dev (`SYNQ_DEV_URL`) or `../client/dist/index.html` in packaged builds.
  - Wires IPC handlers to `fsSandbox.js`, holding `activeRootDir` strictly in main-process memory.
  - Implements `synq:upload-zip` using `archiver('zip')` streaming filtered files from `activeRootDir` directly via `fetch(uploadUrl, { method: "POST", duplex: "half", ... })` (respecting `.git`/`node_modules`/`.env*`/5 MB ignore rules).
- [ ] **Step 3: Verify `electron/main.js` and `preload.js` syntax (`node --check`) and `npm test` in `electron/` & commit**
  - Commit: `feat: add electron desktop app shell and ipc file bridge`

---

### Task 6: Auth-First Login Page & Google Drive–Style Rooms Dashboard (`client/`)

**Files:**
- Create: `client/src/pages/Login.jsx`
- Create: `client/src/components/ShareModal.jsx`
- Create: `client/src/pages/Dashboard.jsx`
- Modify: `client/src/services/api.js` (add `deleteRoom`, `removeMember`, `getExportUrl`)
- Modify: `client/src/App.jsx` (route `/login`, protected `/` → `Dashboard`, `/room/:roomId` → `Room`)

**Interfaces:**
- Consumes: `AuthContext`, `roomsApi` (including `listMine` returning `{ ownedRooms, sharedRooms }`, `delete`, `update`, `setMemberRole`, `removeMember`)

- [ ] **Step 1: Update `client/src/services/api.js` with new v2 room management & export helpers**
- [ ] **Step 2: Build `Login.jsx` (Sign In / Register screen with `?next=` redirect support)**
- [ ] **Step 3: Build `ShareModal.jsx` (Google Drive–style modal: link access dropdown `Private` / `Anyone can view` / `Anyone can edit`, invite user by username/email, change/remove existing members, Copy Invite Link)**
- [ ] **Step 4: Build `Dashboard.jsx` (Google Drive–style workspace home showing `My Rooms` + `Shared With Me`, live `Host Online` / `Offline` badges, `+ New Room` modal, Join-by-Link input, inline Rename, Delete confirmation, Share button)**
- [ ] **Step 5: Wire routes in `App.jsx`, run `npm run build` in `client/` to verify zero errors & commit**
  - Commit: `feat: add login-first flow and drive-style rooms dashboard`

---

### Task 7: VS Code Multi-File Explorer, Editor Tabs & Live Share Host/Guest Room IDE (`client/`)

**Files:**
- Create: `client/src/components/FileExplorer.jsx`
- Create: `client/src/components/EditorTabs.jsx`
- Create: `client/src/utils/fileTypes.js` (extension → Monaco language ID + runnable OnlineCompiler key mapping)
- Modify: `client/src/components/CodeEditor.jsx` (accept `yText` directly instead of hardcoded `doc.getText("monaco")` so switching tabs switches live Yjs bindings seamlessly!)
- Modify: `client/src/components/Navbar.jsx` (add `Host Online`/`Offline` pill, `Link folder` button for desktop host, `Download .zip` button, `Share` button for owner)
- Modify: `client/src/pages/Room.jsx` (multi-file `Y.Map("files")` binding, on-demand `file:request` RPC, Electron Host folder linker + live disk write-back + `chokidar` sync, `Host Offline` screen + `4002` room-deleted handling)

**Interfaces:**
- Consumes: `window.synqDesktop` (when running in Electron), WS `messageType = 2` RPC, `roomsApi`, `executeApi`

- [ ] **Step 1: Create `client/src/utils/fileTypes.js` (extension → Monaco language + OnlineCompiler runnable check)**
- [ ] **Step 2: Create `FileExplorer.jsx` (collapsible nested tree built from `yTree`, file/folder create/rename/delete for editors, collaborator active-file indicators, Download `.zip` button)**
- [ ] **Step 3: Create `EditorTabs.jsx` (open tabs bar with active highlight, collaborator dots, and close button)**
- [ ] **Step 4: Update `CodeEditor.jsx` to bind `MonacoBinding` cleanly to whichever `yText` corresponds to `activeFile` (with clean model switching & remote cursor labels per file)**
- [ ] **Step 5: Update `Navbar.jsx` and `Room.jsx` to wire full Host Live Share mode (Electron folder picker, on-demand `file:request` fulfillment, debounced disk write-back + `chokidar` external-edit sync, `project:zip-request` uploader) AND Collaborator mode (browser or desktop: `Host Offline` gate, on-demand file click, multi-tab editing, Download `.zip`, OnlineCompiler Run, `4001` role update & `4002` room-deleted handling)**
- [ ] **Step 6: Run `npm run build` in `client/` to verify clean build & commit**
  - Commit: `feat: build vs code multi-file explorer, tabs, and live-share room`

---

### Task 8: End-to-End Verification, Whole-Branch Review, Docs & Push

**Files:**
- Modify: `README.md` (document Desktop App launch/packaging, Drive Dashboard, Host Live Share workflow, and Browser Guest join)

- [ ] **Step 1: Run all automated suites (`server` `npm test`, `electron` `npm test`, `client` `npm run build`)**
- [ ] **Step 2: Verify live end-to-end in browser + Electron (login → Drive Dashboard → create/rename/share/delete room → Electron Host links folder → Browser Collaborator joins, opens nested files on demand, edits back to Host disk, downloads `.zip`, Host closes → room goes Offline)**
- [ ] **Step 3: Dispatch fresh whole-branch code review (`pro`), fix any Critical/Important findings via TDD**
- [ ] **Step 4: Update `README.md`, commit, and push all commits cleanly to `https://github.com/SrujanTag/SynQ.git`**
