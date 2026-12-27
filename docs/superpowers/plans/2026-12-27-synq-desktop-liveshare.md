# SynQ — Desktop Host Live Share & Multi-File IDE Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build SynQ into an Electron Desktop Host + Browser/Desktop Collaborator Live Share IDE with a Login-first Rooms Dashboard, multi-file explorer and tabs, on-demand file streaming directly from the Host's local folder, direct disk write-back, room offline-on-host-exit lifecycle, and 1-click `.zip` project download.

**Architecture:** The unified single-port Express + Yjs v13 WebSocket server manages JWT accounts, room permissions (`none`/`viewer`/`editor` + per-user `room_members`), ephemeral in-memory multi-file `Y.Doc` sessions (`tree` + lazy `files` + `meta`), a JSON Host RPC control channel (`messageType = 100`), and a streaming HTTP ZIP export relay. The Electron desktop wrapper (`electron/`) exposes a strict path-jailed local filesystem bridge (`fsSandbox.js`) + `chokidar` watcher + `archiver` ZIP streamer to the exact same React + Monaco frontend (`client/`), allowing the Creator to host from the Desktop App while Collaborators join from either Browser or Desktop App.

**Tech Stack:** Electron 34 + `electron-builder`, `chokidar`, `archiver`, React 19 + Vite 6 + Tailwind CSS v4, `@monaco-editor/react`, `yjs@13`, `y-monaco`, `y-websocket`, Node.js 24 (ESM), Express, `ws`, `y-protocols`, `lib0`, PostgreSQL 19 (`pg`), OnlineCompiler.io, `node:test`.

**Spec:** [docs/superpowers/specs/2026-12-27-synq-desktop-liveshare-design.md](../specs/2026-12-27-synq-desktop-liveshare-design.md)

## Global Constraints

- Single exposed backend port (`PORT`, default `5000`) serving REST, streaming ZIP export, and WS `/ws/:roomId`.
- Source files in Host Live Share rooms are **ephemeral** — never stored in PostgreSQL; when the Host disconnects, the room immediately marks `hostOnline = false` and clears in-memory file contents.
- Strict path-jail in `electron/fsSandbox.js`: reject `..`, absolute paths, drive prefixes, null bytes, symlinks resolving outside `rootPath`, `.git`, `node_modules`, and `.env*` files (except `.env.example`).
- Never expose the Host's absolute OS path to server or collaborators (only folder basename + relative POSIX paths).
- Server-side RBAC: `default_role = 'none'` returns `403` to non-members; `viewer` sockets cannot send Yjs writes OR `fs:create`/`fs:rename`/`fs:delete` RPC frames; only `isOwner` can send `host:register`.
- Git commits follow humanized conventional format (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`) pushed to `https://github.com/SrujanTag/SynQ.git`.

## Review Focus

1. **Path traversal & symlink escape on the Host's PC (`../../Windows/win.ini`, symlink pointing outside folder, `.env` leak):** `electron/fsSandbox.js` must canonicalize via `fs.realpathSync` and reject any path outside `rootPath` or matching sensitive ignore patterns (`.git`, `node_modules`, `.env*`). *(Pinned in Task 4)*
2. **Host crash / abrupt disconnect while collaborators are editing:** Server must detect Host WS close, clear `roomHosts`, set `hostOnline = false`, purge in-memory `yFiles`/`yTree`, reject pending `export` streams cleanly, and transition collaborators to the `Host is offline` screen without hanging. *(Pinned in Task 2 & Task 7)*
3. **Private room (`default_role = 'none'`) access enforcement & member revocation:** Uninvited users must get HTTP `403` on REST (`GET /rooms/:id`, `/export`, `/execute`) and WS `403` on upgrade; revoking a member via `DELETE /api/rooms/:id/members/:userId` must immediately close their open WS with code `4001`. *(Pinned in Task 1 & Task 2)*
4. **Viewer forging `fs:create` / `fs:delete` / `host:register` RPC frames over WebSocket:** Server must check `access.role === 'editor'` for FS mutations and `access.isOwner` for `host:register`, dropping unauthorized frames before forwarding to the Host. *(Pinned in Task 2)*
5. **Echo loop between Host disk write-back and `chokidar` file watcher:** Writing a collaborator's Yjs edit to the Host's disk triggers `chokidar`'s `change` event; Host must suppress self-writes for that path briefly so it never double-applies or ping-pongs edits back into Yjs. *(Pinned in Task 4)*

---

## File Structure

- `server/schema.sql` — Expand `rooms.default_role` CHECK to `('none','viewer','editor')` and add `host_folder_name VARCHAR(255)` (idempotent migration block).
- `server/services/permissions.js` — Support `default_role = 'none'` returning `role: 'none'`.
- `server/routes/rooms.js` — `GET /` (`rooms`, `ownedRooms`, `sharedRooms` + `hostOnline`), `DELETE /:id` (WS `4002`), `DELETE /:id/members/:userId` (WS `4001`), `POST/GET /:id/export/:exportId` streaming ZIP relay.
- `server/wsServer.js` — Add `MESSAGE_RPC = 100` Host Live Share relay (`host:register`, `host:tree-sync`, `file:request`, `fs:create`, `fs:rename`, `fs:delete`, `fs:error`, `project:zip-request`), `isHostOnline(roomId)`, host-disconnect offline teardown, `notifyRoomDeleted(roomId)` (`4002`), and `requestHostZip(roomId, exportId)`.
- `electron/package.json` — Electron app + `electron-builder` Windows NSIS config + `chokidar` + `archiver`.
- `electron/fsSandbox.js` — Path-jailed local folder tree scanner, safe read/write/create/rename/delete, ignore rules (`.git`, `node_modules`, `.env*`, binaries), and `chokidar` echo-suppressed watcher.
- `electron/preload.cjs` — Safe `contextBridge.exposeInMainWorld("synqDesktop", ...)` API.
- `electron/main.js` — BrowserWindow loading Vite dev URL or built `client/dist/index.html`, IPC handlers wired to `fsSandbox.js`, and streaming `archiver` ZIP upload.
- `client/src/pages/Login.jsx` — Dedicated auth-first Sign In / Register screen redirecting to `/` (or `?next=`).
- `client/src/pages/Dashboard.jsx` — Rooms Dashboard (`My rooms`, `Shared with me`, live `Host online`/`Offline` pill, `New room`, Rename, Delete, Permissions modal).
- `client/src/components/ShareModal.jsx` — Permissions dialog (`Restricted` / `Anyone can view` / `Anyone can edit`, add/change/remove users by username or email, Copy room link).
- `client/src/components/FileExplorer.jsx` — Collapsible nested folder/file tree with New File / New Folder / Rename / Delete, active collaborator file badges, and Download `.zip`.
- `client/src/components/EditorTabs.jsx` — Open-file tab strip with language badges and close buttons.
- `client/src/pages/Room.jsx` + `client/src/components/CodeEditor.jsx` — Multi-file `Y.Map("files")` binding, on-demand `file:request` RPC, Electron Host folder linker + live disk write-back + `chokidar` sync, `Host offline` view, and Download `.zip`.

---

### Task 1: Schema Migration & Rooms Dashboard API (`DELETE`, Private Access, Shared Rooms)
- [ ] Write failing tests in `server/tests/rooms-dashboard.test.js`
- [ ] Confirm RED failure
- [ ] Update `schema.sql`, `permissions.js`, `routes/rooms.js`, run `npm run db:init`
- [ ] Run full `npm test` in `server/` and commit `feat: add room deletion, private access, and shared rooms api`

### Task 2: Host Live Share WebSocket RPC Relay, Ephemeral Offline Teardown & Private Guard
- [ ] Write failing tests in `server/tests/liveshare-ws.test.js`
- [ ] Confirm RED failure
- [ ] Implement `MESSAGE_RPC = 100`, host tracking, RBAC RPC filtering, ephemeral offline teardown, and `4002` delete close in `server/wsServer.js` & `server/index.js`
- [ ] Run full `npm test` in `server/` and commit `feat: add host live-share ws relay and offline teardown`

### Task 3: Streaming Project ZIP Export Relay (`/api/rooms/:id/export`)
- [ ] Write failing tests in `server/tests/export-zip.test.js`
- [ ] Confirm RED failure
- [ ] Implement in-memory export rendezvous streamer in `server/routes/rooms.js`
- [ ] Run full `npm test` in `server/` and commit `feat: add streaming zip project download endpoint`

### Task 4: Electron Desktop Host Sandbox (`electron/fsSandbox.js`)
- [ ] Initialize `electron/package.json` (`chokidar`, `archiver`, `electron`, `electron-builder`) and install dependencies
- [ ] Write failing tests in `electron/tests/fsSandbox.test.js`
- [ ] Confirm RED failure
- [ ] Implement `electron/fsSandbox.js`, verify GREEN, and commit `feat: add path-jailed desktop filesystem sandbox and watcher`

### Task 5: Electron Main Process & Preload IPC Bridge (`electron/main.js`, `preload.cjs`)
- [ ] Implement `electron/preload.cjs` and `electron/main.js` + `electron-builder` config
- [ ] Verify syntax (`node --check`) and `npm test` in `electron/`
- [ ] Commit `feat: add electron desktop host shell and ipc bridge`

### Task 6: Login-First Flow & Rooms Dashboard (`client/`)
- [ ] Update `client/src/services/api.js`
- [ ] Build `Login.jsx`, `ShareModal.jsx`, `Dashboard.jsx`, wire routes in `App.jsx`
- [ ] Run `npm run build` in `client/` and commit `feat: add login screen and rooms dashboard`

### Task 7: Multi-File Explorer, Editor Tabs & Live Share Workspace (`client/`)
- [ ] Create `fileTypes.js`, `FileExplorer.jsx`, `EditorTabs.jsx`
- [ ] Update `CodeEditor.jsx`, `Navbar.jsx`, and `Room.jsx` (using `MESSAGE_RPC = 100` via `provider.messageHandlers[100]`)
- [ ] Run `npm run build` in `client/` and commit `feat: build multi-file explorer, tabs, and host live-share workspace`

### Task 8: Verification, Whole-Branch Review, Docs & Push
- [ ] Run all automated suites (`server` `npm test`, `electron` `npm test`, `client` `npm run build`)
- [ ] Restart live backend daemon and verify end-to-end in browser
- [ ] Dispatch fresh whole-branch code review (`pro`), fix Critical/Important findings via TDD
- [ ] Update `README.md`, commit, and push `main` to `https://github.com/SrujanTag/SynQ.git`
