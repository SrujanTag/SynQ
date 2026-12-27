# SynQ — Design Document & Implementation Roadmap

**Date:** 2026-12-27
**Repository:** `https://github.com/SrujanTag/SynQ.git`
**Status:** Draft (pending review & approval)

---

## 1. Intent & Why

**SynQ** is a browser-based, real-time collaborative code editor (in the spirit of VS Code Live Share and Replit) built as a portfolio- and resume-ready full-stack project. Multiple developers can open a shared room URL in any browser—with zero local software or compiler installs—edit code simultaneously with conflict-free CRDT synchronization and live colored cursors, persist room state to PostgreSQL, execute C++, Java, Python, and JavaScript in a cloud sandbox, keep editing offline, save/restore version snapshots, and manage `Editor` vs `Read-Only Viewer` access.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- **Conflict-free real-time editing:** Concurrent multi-user editing and live cursor presence powered by Monaco Editor, Yjs (CRDT), `y-monaco`, and Yjs Awareness.
- **Single-port unified backend:** Express REST API and Yjs WebSocket server running on one HTTP server/port so the backend deploys cleanly to free-tier hosts (Render, Railway, Fly.io).
- **Debounced PostgreSQL persistence:** Store compressed Yjs binary state (`BYTEA`) in PostgreSQL after typing pauses (2-second debounce) and on last-client disconnect, avoiding per-keystroke DB writes.
- **Sandboxed multi-language execution:** Execute C++, Java, Python, and JavaScript via OnlineCompiler.io's Piston-compatible API, proxied through Express (`POST /api/execute`) and broadcast to all room participants.
- **Offline resilience:** Cache room state locally in IndexedDB (`y-indexeddb`) so edits continue offline and auto-merge on reconnect.
- **Version history:** Save named snapshots into PostgreSQL (`room_snapshots`) and restore any snapshot live across all connected clients.
- **Auth & RBAC without demo friction:** JWT authentication (`Editor` vs `Read-Only Viewer` roles) plus guest join for public rooms so recruiters and collaborators can test a live room in one click without a mandatory signup wall.
- **Clean git history:** Short, natural, human-written conventional commits (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`) pushed to `SrujanTag/SynQ`.

### Non-Goals (v1)
- Multi-file project trees, file explorers, or interactive terminal/PTY sessions.
- Multi-node WebSocket horizontal scaling via Redis Pub/Sub (documented as the scaling path, not built in v1).
- Interactive streaming `stdin` during execution (a simple optional `stdin` input field sent with the run request is sufficient).
- OAuth/social login or paid billing tiers.

### Anti-Goals
- **Never execute untrusted user code on the Express server** (no `child_process` compilers on the host).
- **Never expose secrets to the client** (`ONLINECOMPILER_API_KEY`, `JWT_SECRET`, `DATABASE_URL` stay server-side in `server/.env`).
- **Never write to PostgreSQL on every keystroke.**
- **Never block demo visitors behind a forced login screen** when opening a shared public room link.

---

## 3. Environment & Constraints

- **Local dev machine:** Windows, Node.js v24.11.1, npm 11.6.2, Git, PostgreSQL 19.0 installed locally via Scoop (`localhost:5432`, user `postgres`, blank local password).
- **Code execution provider:** OnlineCompiler.io (`POST https://api.onlinecompiler.io/api/v2/piston/execute`, authenticated via `Authorization: <ONLINECOMPILER_API_KEY>`). Note: the legacy public `emkc.org` Piston API became whitelist-only in Feb 2026 and is not used.
- **Deployment targets:** Frontend on Vercel or Netlify; unified Backend + PostgreSQL on Render, Railway, or Fly.io (single exposed port per web service).

---

## 4. Approaches Considered

### Approach 1: Single-Port Unified Backend + Full Resume Feature Set *(Selected)*
- **Design:** Express REST API and `@y/websocket-server` share one Node `http.Server` via WebSocket `upgrade` routing, backed by PostgreSQL 19 and OnlineCompiler.io. Includes all 4 phases (live editing, Postgres persistence, OnlineCompiler.io execution, offline sync, version snapshots, JWT auth + Editor/Viewer roles, polished dark IDE UI).
- **Trade-offs:** Larger initial build than a bare MVP, mitigated by phased implementation and verification. Deploys directly to free tiers with no port-splitting rewrite and satisfies every resume talking point.

### Approach 2: Single-Port Unified Backend + Core MVP First
- **Design:** Same single-port server, Postgres persistence, and OnlineCompiler.io runner, but defers JWT auth/roles and version snapshots to a second pass.
- **Trade-offs:** Faster initial demo, but leaves RBAC and version history incomplete for resume demos.

### Approach 3: Strict Two-Port Blueprint Split (`PORT=5000` + `WS_PORT=1234`)
- **Design:** Separate Express HTTP server and standalone Yjs WebSocket server on two ports.
- **Trade-offs:** Mirrors raw starter tutorials, but free cloud hosts only expose one public port per service, requiring two separate deployments or a reverse proxy.

---

## 5. System Architecture & Key Decisions

```text
[ Browser: React + Monaco + Yjs + y-indexeddb ]
       |                              ^
       | REST (HTTP/JSON)             | WebSocket (/ws/<roomId>, binary Yjs diffs + Awareness)
       v                              v
+--------------------------------------------------------+
|  Node.js Unified Server (single PORT, e.g. 5000)       |
|  - Express: /api/auth, /api/rooms, /api/execute        |
|  - WS Upgrade: @y/websocket-server + RBAC guard        |
|  - Debounced Persistence (2s) + Disconnect Flush       |
+-------------------+--------------------+---------------+
                    |                    |
        SQL (pg)    v                    v  HTTPS (API Key)
      [ PostgreSQL 19 (BYTEA) ]   [ OnlineCompiler.io (gVisor) ]
```

### 5.1 Unified Server & Module Format (`server/`)
- Node.js ESM (`"type": "module"`), Express, `ws`, `yjs`, `@y/websocket-server`, `pg`, `cors`, `dotenv`, `bcryptjs`, `jsonwebtoken`.
- Single `http.createServer(app)` listens on `process.env.PORT || 5000`.
- WebSocket `upgrade` events matching `/ws/:roomId` are authenticated (optional `?token=<jwt>` query param), checked against the room's role policy (`room_members` or `rooms.default_role`), and handed to `WebSocketServer({ noServer: true })` → `setupWSConnection`.
- **Server-side Read-Only Enforcement:** Viewers receive Yjs sync updates and Awareness presence, but any incoming Yjs sync step-2 / update messages (`messageType === 0` with sync sub-type `1` or `2`) from a `viewer` socket are dropped server-side in addition to setting Monaco `readOnly: true` on the client.
- **Live Role Updates *(builder/design call)*:** The unified server tracks active WebSocket connections per room. When an owner updates `default_role` or assigns a member role via REST, affected open sockets are closed with custom WebSocket close code `4001` (`role-updated`), causing affected clients to immediately re-fetch `GET /api/rooms/:id` and reconnect with the new role and updated Monaco `readOnly` state.

### 5.2 Shared Yjs Document Model (`Y.Doc` per Room)
- `doc.getText("monaco")` — Primary collaborative source code buffer bound via `y-monaco`.
- `doc.getMap("meta")` — Synchronized room state:
  - `language`: active language key (`cpp` | `python` | `javascript` | `java`).
  - `lastRun`: `{ stdout, stderr, exitCode, language, ranBy, timestamp, isRunning }` so clicking **Run** shows live execution state and output to everyone in the room.
- **Awareness (`user` field):** `{ name, color, role }` drives remote colored cursors, selection highlights, and the active users list.

### 5.3 PostgreSQL Schema (`server/schema.sql`)
- `pgcrypto` extension enabled for `gen_random_uuid()`.
- **`users`**: `id SERIAL PK`, `username VARCHAR(50) UNIQUE NOT NULL`, `email VARCHAR(100) UNIQUE NOT NULL`, `password_hash TEXT NOT NULL`, `created_at TIMESTAMP`.
- **`rooms`**: `id UUID PK DEFAULT gen_random_uuid()`, `name VARCHAR(100) NOT NULL`, `language VARCHAR(20) DEFAULT 'cpp'`, `owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL`, `default_role VARCHAR(20) NOT NULL DEFAULT 'editor' CHECK (default_role IN ('editor', 'viewer'))`, `yjs_state BYTEA`, `created_at TIMESTAMP`, `updated_at TIMESTAMP`.
- **`room_members`**: `room_id UUID REFERENCES rooms(id) ON DELETE CASCADE`, `user_id INTEGER REFERENCES users(id) ON DELETE CASCADE`, `role VARCHAR(20) NOT NULL CHECK (role IN ('editor', 'viewer'))`, `PRIMARY KEY (room_id, user_id)`.
- **`room_snapshots`**: `id SERIAL PK`, `room_id UUID REFERENCES rooms(id) ON DELETE CASCADE`, `label VARCHAR(100) NOT NULL`, `created_by VARCHAR(50)`, `snapshot_state BYTEA NOT NULL`, `created_at TIMESTAMP`, indexed on `room_id`.

### 5.4 Debounced Persistence & Snapshot Restore
- **`bindState(docName, ydoc)`**: Fetches `yjs_state` from `rooms` where `id = docName`; if non-null, calls `Y.applyUpdate(ydoc, state)`. Subscribes to `ydoc.on('update', ...)` with a 2,000 ms per-room debounce timer writing `Buffer.from(Y.encodeStateAsUpdate(ydoc))` to `rooms.yjs_state`, syncing `yMeta.get('language')` (if set) to `rooms.language`, and bumping `updated_at`.
- **`writeState(docName, ydoc)`**: Clears any pending debounce timer and immediately flushes `Y.encodeStateAsUpdate(ydoc)` to PostgreSQL when the room empties.
- **Snapshot Restore (CRDT-safe):** Because applying an older Yjs binary update onto a newer `Y.Doc` is a no-op (the newer doc already contains those logical clock entries), restoring a snapshot decodes `snapshot_state` into a temporary `Y.Doc`, reads `tempDoc.getText("monaco").toString()`, and replaces the live room's `yText` inside a single `liveDoc.transact(...)` so all connected clients update atomically and history remains valid.

### 5.5 Code Execution Proxy (`POST /api/execute`)
- Request: `{ roomId: string, language: "cpp"|"python"|"javascript"|"java", code: string, stdin?: string }`.
- Authorization *(design call)*: Checks caller's effective role on `roomId` (same JWT/guest logic as room join); only `editor` / room `owner` can execute code. Viewers see the Run button disabled with a "View-only" badge and still receive shared output live via `yMeta.lastRun`.
- Validation: Rejects unsupported languages, empty code, or code > 64 KB; applies lightweight per-IP rate limiting (e.g., 20 runs/minute).
- Provider mapping to `https://api.onlinecompiler.io/api/v2/piston/execute`:
  - `cpp` → `language: "c++"`, `files: [{ name: "main.cpp", content: code }]`
  - `python` → `language: "python"`, `files: [{ name: "main.py", content: code }]`
  - `javascript` → `language: "javascript"`, `files: [{ name: "main.js", content: code }]`
  - `java` → `language: "java"`, `files: [{ name: "Main.java", content: code }]`
- If `ONLINECOMPILER_API_KEY` is missing, returns `503` with a clear message telling the developer to add their free key in `server/.env`.

### 5.6 REST API Surface & Permissions
- **Role Permission Matrix *(design call)*:**
  - **Viewer:** Read-only code view, live cursor presence, view shared execution output and snapshot list. Cannot edit code, run code, switch language, or save/restore snapshots.
  - **Editor (including Owner):** Edit code, run code (broadcast via `yMeta.lastRun`), switch language (synced via `yMeta.language` and persisted to `rooms.language`), and save/restore snapshots.
  - **Owner (signed-in room creator only):** Rename room, toggle `default_role` (`editor` vs `viewer`), and assign per-user roles via `room_members`.
- **Guest-Created Rooms *(design call)*:** Unauthenticated guests can create a room, which always uses `default_role = 'editor'` (`owner_id = NULL`). API rejects `default_role: 'viewer'` for unauthenticated creation so guests cannot lock themselves out, and owner-only controls are gated behind signed-in ownership.
- **Health:** `GET /api/health` (verifies server + DB connectivity).
- **Auth:** `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`.
- **Rooms:**
  - `POST /api/rooms` — Create room (`name`, `language`, optional `default_role` for signed-in users; attaches `owner_id` if authenticated).
  - `GET /api/rooms/:id` — Fetch room metadata + caller's effective role (`editor` or `viewer`) + `isOwner`.
  - `PATCH /api/rooms/:id` — Owner-only update of `name` or `default_role` (`editor` | `viewer`); triggers live WS close code `4001` for affected sockets when `default_role` changes.
  - `POST /api/rooms/:id/members` — Owner-only role assignment for a user by username/email; triggers live WS close code `4001` for that user's open sockets in the room.
- **Snapshots:**
  - `GET /api/rooms/:id/snapshots` — List snapshots (`id`, `label`, `created_by`, `created_at`).
  - `POST /api/rooms/:id/snapshots` — Save snapshot (editors/owner only).
  - `POST /api/rooms/:id/snapshots/:snapshotId/restore` — Restore snapshot into live `Y.Doc` and DB (editors/owner only).
- **Execution:** `POST /api/execute` (editors/owner only).

### 5.7 Frontend Structure (`client/`)
- React + Vite (ES6+ JS), Tailwind CSS, React Router, `@monaco-editor/react`, `yjs`, `y-monaco`, `y-websocket`, `y-indexeddb`, `axios`, `lucide-react`.
- **Home Page (`/`):** Branded SynQ landing screen with Create Room form, Join Room by ID/URL form, display name input, and optional Sign In / Register modal (guests can jump straight into a room).
- **Room Page (`/room/:roomId`):**
  - **Navbar:** SynQ logo, room name, language dropdown (`C++`, `Java`, `Python`, `JavaScript`), live connection/offline status pill, `Copy Link` button with toast, and `Run` button.
  - **Sidebar:** Active participants with colored avatars & role badges, room access control toggle (`Public Editors` vs `Read-Only Visitors`) for room owners, and collapsible **Version History** list with `Save Snapshot` and `Restore` actions.
  - **Editor:** Full-height Monaco Editor (`vs-dark`) bound to `y-monaco` with styled remote cursor flags (`yRemoteSelection` / `yRemoteSelectionHead` CSS) and `readOnly` mode for viewers.
  - **Output Panel:** Collapsible bottom panel with optional `stdin` input, `stdout`/`stderr` output, exit code badge, and "Last run by `<user>`" metadata synced via `yMeta`.

---

## 6. Complete 4-Phase Implementation Roadmap

### Phase 1: Project Setup, Database & Core Real-Time Editor
1. Initialize `client/` (React + Vite + Tailwind + Monaco + Yjs) and `server/` (Express + `ws` + `@y/websocket-server` + `pg`) with `.gitignore` and `.env.example`.
2. Create `collab_editor` database in local PostgreSQL 19 and apply `server/schema.sql`.
3. Build unified single-port HTTP + WebSocket server (`server/index.js`, `server/wsServer.js`).
4. Build `Home.jsx`, `Room.jsx`, and `CodeEditor.jsx` with live multi-tab syncing and colored remote cursors.
5. **Milestone check:** Open two browser tabs in the same room; verify simultaneous typing, colored cursors, and clean room routing.

### Phase 2: PostgreSQL Persistence & Room Management
1. Implement `POST /api/rooms`, `GET /api/rooms/:id`, `PATCH /api/rooms/:id`, and `GET /api/health`.
2. Wire `setPersistence` (`bindState` + 2s debounced save + `writeState` flush) to PostgreSQL `rooms.yjs_state`.
3. Sync language selection via `yMeta` and persist language updates to PostgreSQL.
4. **Milestone check:** Edit code, wait >2s, restart the Node server, refresh the browser, and verify the exact code reloads from PostgreSQL.

### Phase 3: Shared Code Execution, Offline Sync & Version Snapshots
1. Implement `POST /api/execute` proxying to OnlineCompiler.io with validation and rate limiting.
2. Build `OutputPanel.jsx` and sync execution state/results across all room users via `yMeta`.
3. Add `y-indexeddb` offline persistence and online/offline status indicator in `Navbar.jsx`.
4. Implement snapshot endpoints (`GET/POST/restore`) and the Version History panel in `Sidebar.jsx`.
5. **Milestone check:** Run code in C++/Python/JS/Java and confirm all tabs receive output; disconnect network, type offline, reconnect and verify merge; save and restore a snapshot across live tabs.

### Phase 4: Auth, Roles, UI Polish & Deployment Readiness
1. Implement JWT auth (`/api/auth/register`, `/api/auth/login`, `/api/auth/me`) and optional auth modal on the frontend.
2. Enforce `Editor` vs `Read-Only Viewer` roles on both UI (Monaco `readOnly`) and WebSocket server (drop unauthorized Yjs writes).
3. Polish dark IDE styling, responsive layout, copy-link toast, loading/error states, and `README.md` with setup + Vercel/Render deployment guide.
4. **Milestone check:** Verify viewer cannot modify code even via WebSocket, owner can toggle room access, production build (`vite build`) succeeds, and all commits are pushed cleanly to `https://github.com/SrujanTag/SynQ.git`.

---

## 7. Left to the Builder

- Exact Tailwind dark IDE color tokens, typography pairing, and micro-interaction animations.
- Exact toast/notification helper and modal component structure.
- Starter code templates per language (`cpp`, `python`, `javascript`, `java`) when a brand-new room is created.
- Automated smoke/integration test scripts for API endpoints, persistence, and RBAC.
