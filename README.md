# SynQ

Real-time collaborative code editor and live project workspace—built with **Electron**, **React**, **Monaco Editor**, **Yjs (CRDTs)**, **Node.js / Express**, **WebSockets**, **PostgreSQL**, and **OnlineCompiler.io**.

Sign in to your **Rooms Dashboard** to create, rename, delete, and manage permissions (`Restricted`, `Anyone can view`, `Anyone can edit`, plus per-user invites). Link a real project folder from your PC using **SynQ Desktop**, and collaborators can join instantly from **either a web browser or the desktop app**—browsing the folder tree on demand, editing files with live colored cursors directly onto the host's disk, running C++/Java/Python/JS code in a cloud sandbox, and downloading a `.zip` copy whenever needed. When the host disconnects, the room automatically goes **offline**.

---

## Architecture

```text
[ Host: SynQ Desktop (Electron) ]              [ Collaborator: Browser or Desktop ]
  Local Folder (path-jailed fsSandbox)           File Explorer + Tabs + Monaco
  chokidar watcher + direct disk write-back      On-demand file open + Download .zip
               |                                                |
               +===== WSS /ws/<roomId>?token=... (Yjs + RPC) ===+
                                       |
               +-----------------------v------------------------+
               |  Node.js Unified Server (single PORT, 5000)    |
               |  - Express: /api/auth, /api/rooms, /api/execute|
               |             /api/rooms/:id/export (ZIP stream) |
               |  - WS: Yjs Sync (0), Awareness (1),            |
               |        Host Control RPC (100)                  |
               |  - Ephemeral RoomDoc (clears on host exit)     |
               +-----------------------+------------------------+
                                       |
                                  PostgreSQL
                       (users, rooms metadata, room_members)
```

### Key Engineering Decisions
- **Host-anchored Live Share:** Source code stays on the host's computer—zero slow full-repo cloning or DB storage of project files. Only the file tree metadata travels on join; individual files stream into Yjs on demand when clicked.
- **Instant Browser Join + Desktop Hosting:** The creator hosts a local folder through **SynQ Desktop (Electron)**; collaborators join in one click from any browser (no install required) or from SynQ Desktop.
- **Strict Path-Jailed Sandbox (`electron/fsSandbox.js`):** Canonicalizes paths with `fs.realpathSync`, blocks traversal (`..`), absolute paths, external symlinks/junctions, `.git`, `node_modules`, build artifacts, and `.env*` secret files (while keeping `.env.example` accessible). Uses self-write suppression on `chokidar` to prevent disk write-back echo loops.
- **Single-Port Unified Backend:** Express REST endpoints, streaming `.zip` export relay, and Yjs WebSockets share one `http.Server` and port so deployment works cleanly on free cloud tiers (Render, Railway, Fly.io).
- **Server-Side RBAC & Ephemeral Teardown:** Private rooms (`default_role = 'none'`) reject unauthorized REST and WebSocket upgrades with `403`. Viewers cannot send Yjs writes or `fs:create`/`rename`/`delete` RPC commands. Revoking a member closes their open socket immediately with code `4001`; deleting a room closes sockets with `4002`; disconnecting the host clears ephemeral file/tree state and switches the room offline.
- **Zero-Storage Streaming `.zip` Export:** Collaborators download the project via `GET /api/rooms/:id/export`, piped directly from the host's `archiver` stream (`POST /api/rooms/:id/export/:exportId`) without writing ZIP files to server disk or PostgreSQL.
- **Sandboxed Code Execution:** Clicking **Run** executes the active C++, Java, Python, or JavaScript file through `POST /api/execute` proxied to OnlineCompiler.io's gVisor-sandboxed API.

---

## Project Structure

```text
SynQ/
├── client/                     # React + Vite + Tailwind CSS v4 + Monaco + Yjs
│   ├── src/
│   │   ├── components/         # CodeEditor, FileExplorer, EditorTabs, Navbar, ShareModal, OutputPanel
│   │   ├── context/            # AuthContext (JWT session)
│   │   ├── pages/              # Login, Dashboard, Room
│   │   ├── services/           # Axios API, WS URL, and ZIP export helpers
│   │   └── utils/              # File-extension mapping & cursor palette
│   ├── vercel.json             # SPA route rewrite for Vercel
│   └── vite.config.js          # Dev proxy (/api & /ws -> :5000) + chunk splitting
├── electron/                   # SynQ Desktop App (Host + Collaborator)
│   ├── fsSandbox.js            # Path-jailed FS scanner, CRUD, and echo-free watcher
│   ├── preload.cjs             # contextBridge IPC API (window.synqDesktop)
│   ├── main.js                 # Electron window, dialog, IPC, and ZIP streamer
│   └── tests/                  # Sandbox security & watcher tests (node --test)
└── server/                     # Node.js ESM + Express + ws + yjs + pg
    ├── middleware/             # JWT sign/verify + optionalAuth / requireAuth
    ├── routes/                 # auth.js, rooms.js (+delete/share/export), execute.js
    ├── services/               # permissions.js, executor.js, starterTemplates.js
    ├── scripts/                # initDb.js (idempotent DB + schema setup)
    ├── tests/                  # Integration & unit tests (node --test)
    ├── schema.sql              # PostgreSQL schema
    ├── wsServer.js             # Unified Yjs WS + RPC relay + RBAC + offline teardown
    ├── app.js                  # Express app factory
    └── index.js                # Single-port HTTP + WS entry point
```

---

## Local Setup

### Prerequisites
- **Node.js 20+** (tested on Node 24)
- **PostgreSQL 15+** running locally on port `5432`
- *(Optional, for running code)* A free API key from [OnlineCompiler.io](https://api.onlinecompiler.io/compilers/api-keys/)

### 1. Backend (`server/`)
```bash
cd server
npm install
cp .env.example .env
```

Edit `server/.env`:
```env
PORT=5000
DATABASE_URL=postgresql://postgres@localhost:5432/collab_editor
JWT_SECRET=replace_with_a_long_random_secret
CLIENT_URL=http://localhost:5173
ONLINECOMPILER_API_KEY=your_onlinecompiler_api_key
```

Initialize PostgreSQL tables and start the backend:
```bash
npm run db:init
npm run dev
```

### 2. Web Frontend (`client/`)
In a second terminal:
```bash
cd client
npm install
npm run dev
```
Open `http://localhost:5173`, create an account, and you'll land on the **Rooms Dashboard**.

### 3. Desktop App (`electron/`) — Required Only to Host a Local Folder
In a third terminal (with the backend and frontend running):
```bash
cd electron
npm install
npm start
```
Sign in inside the SynQ Desktop window, open any room you own, and click **Choose folder on this PC**. Collaborators can then join via the room link from any browser (or SynQ Desktop), edit files directly onto your folder, and download a `.zip` copy.

To package a Windows installer (`.exe`):
```bash
cd client && npm run build
cd ../electron && npm run dist
```

### 4. Run Tests
```bash
cd server && npm test
cd ../electron && npm test
```

---

## REST & WebSocket API

| Method & Path | Access | Description |
|---|---|---|
| `GET /api/health` | Public | Server & PostgreSQL health check |
| `POST /api/auth/register` | Public | Register account (returns JWT) |
| `POST /api/auth/login` | Public | Sign in with email or username |
| `GET /api/auth/me` | Auth | Current signed-in user |
| `GET /api/rooms` | Auth | Returns `ownedRooms` and `sharedRooms` with live `hostOnline` |
| `POST /api/rooms` | Guest / Auth | Create room (`default_role`: `none`, `viewer`, `editor`) |
| `GET /api/rooms/:id` | Permitted | Fetch room metadata, caller role, and `hostOnline` (`403` if restricted) |
| `PATCH /api/rooms/:id` | Owner | Rename room, change `default_role`, or update `host_folder_name` |
| `DELETE /api/rooms/:id` | Owner | Delete room and disconnect active sockets (WS `4002`) |
| `POST /api/rooms/:id/members` | Owner | Grant or update a user's `editor`/`viewer` role (WS `4001`) |
| `DELETE /api/rooms/:id/members/:userId` | Owner | Revoke member access (WS `4001`) |
| `GET /api/rooms/:id/export` | Permitted | Stream `.zip` download of the host's linked project folder |
| `POST /api/rooms/:id/export/:exportId` | Owner | Stream host `.zip` archive directly to waiting collaborator |
| `POST /api/execute` | Editor / Owner | Execute code in OnlineCompiler.io sandbox |
| `WS /ws/:roomId?token=<jwt>` | Permitted | Yjs Sync (`0`), Awareness (`1`), and Host Control RPC (`100`) |

---

## Deployment

- **Database:** Free PostgreSQL on **Neon**, **Supabase**, or **Render PostgreSQL**.
- **Backend (Render Blueprint included in `render.yaml`):** Root `server/`, build `npm install && npm run db:init`, start `npm start`, env `DATABASE_URL`, `DATABASE_SSL=true`, `JWT_SECRET`, `ONLINECOMPILER_API_KEY`, `CLIENT_URL`.
- **Frontend (Vercel):** Root `client/`, build `npm run build`, output `dist`, env `VITE_API_URL`, `VITE_WS_URL`. SPA rewrite is preconfigured in `client/vercel.json`.
