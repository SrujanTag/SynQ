# SynQ

Real-time collaborative code editor in the browser—built with **React**, **Monaco Editor**, **Yjs (CRDTs)**, **Node.js / Express**, **WebSockets**, **PostgreSQL**, and **OnlineCompiler.io**.

Multiple users can join a room with a link, edit code simultaneously with live colored cursors, keep editing offline via IndexedDB, persist binary CRDT state to PostgreSQL with debounced writes, save/restore version snapshots, manage `Editor` vs `Read-Only Viewer` access, and execute **C++**, **Java**, **Python**, and **JavaScript** inside a cloud sandbox with zero local compiler installs.

---

## Architecture

```text
[ Browser: React + Monaco + Yjs + y-indexeddb ]
       |                              ^
       | REST (HTTP/JSON)             | WebSocket (/ws/<roomId>, binary diffs + Awareness)
       v                              v
+--------------------------------------------------------+
|  Node.js Unified Server (single PORT, default 5000)    |
|  - Express: /api/auth, /api/rooms, /api/execute        |
|  - WS Upgrade: Yjs sync + server-side RBAC guard       |
|  - Debounced Persistence (2s) + Disconnect Flush       |
+-------------------+--------------------+---------------+
                    |                    |
        SQL (pg)    v                    v  HTTPS (API Key)
      [ PostgreSQL (BYTEA) ]      [ OnlineCompiler.io (gVisor) ]
```

### Key Engineering Decisions
- **Conflict-free concurrent editing (CRDTs):** `yjs` + `y-monaco` transmit compact binary deltas (`Uint8Array`) instead of full file snapshots, merging concurrent edits without overwriting cursors.
- **Single-port unified backend:** Express REST endpoints and WebSocket upgrades share one `http.Server` and port so the backend deploys cleanly to free tiers (Render, Railway, Fly.io).
- **Debounced PostgreSQL persistence:** Active rooms live in memory and write `Y.encodeStateAsUpdate(doc)` to `rooms.yjs_state` (`BYTEA`) 2 seconds after edits pause—plus an immediate flush when the last user disconnects.
- **Server-side RBAC enforcement:** Read-only viewers get Monaco `readOnly` on the client *and* the WebSocket server drops any forged Yjs sync-write frames from viewer sockets. Live role changes close affected sockets with code `4001` so clients refresh permissions immediately.
- **CRDT-safe version snapshots:** Restoring an older snapshot decodes it into a temporary `Y.Doc` and replaces the live `Y.Text` inside a single `transact()` call so all connected tabs update cleanly.
- **Sandboxed cloud execution:** Code execution is proxied through `POST /api/execute` to OnlineCompiler.io's gVisor-sandboxed Piston-compatible API, keeping API keys off the client and untrusted code off the app server.

---

## Project Structure

```text
SynQ/
├── client/                     # React + Vite + Tailwind CSS v4 + Monaco + Yjs
│   ├── src/
│   │   ├── components/         # CodeEditor, Navbar, Sidebar, OutputPanel, AuthModal, Toast
│   │   ├── context/            # AuthContext (JWT session)
│   │   ├── pages/              # Home, Room
│   │   ├── services/           # Axios API + WS URL helpers
│   │   └── utils/              # Language configs & starter code
│   └── vite.config.js          # Dev proxy (/api & /ws -> :5000)
└── server/                     # Node.js ESM + Express + ws + yjs + pg
    ├── middleware/             # JWT sign/verify + optionalAuth / requireAuth
    ├── routes/                 # auth.js, rooms.js (incl. snapshots), execute.js
    ├── services/               # permissions.js, executor.js
    ├── scripts/                # initDb.js (creates DB + applies schema.sql)
    ├── tests/                  # Integration & unit tests (node --test)
    ├── schema.sql              # PostgreSQL schema
    ├── db.js                   # pg Pool + health check
    ├── wsServer.js             # Unified Yjs WS server + debounced persistence + RBAC
    ├── app.js                  # Express app factory
    └── index.js                # Single-port HTTP + WS entry point
```

---

## Local Setup

### Prerequisites
- **Node.js 20+** (tested on Node 24)
- **PostgreSQL 15+** running locally on port `5432`
- *(For running code)* A free API key from [OnlineCompiler.io](https://api.onlinecompiler.io/compilers/api-keys/) (100,000 free runs/month, no credit card required)

### 1. Configure Backend (`server/`)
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

Create the `collab_editor` database and tables:
```bash
npm run db:init
```

Start the backend (serves REST + WebSockets on port `5000`):
```bash
npm run dev
```

### 2. Run Frontend (`client/`)
In a second terminal:
```bash
cd client
npm install
npm run dev
```

Open `http://localhost:5173` in two browser tabs, create a room, copy the room link into the second tab, and start typing!

### 3. Run Backend Tests
```bash
cd server
npm test
```

---

## REST & WebSocket API

| Method & Path | Access | Description |
|---|---|---|
| `GET /api/health` | Public | Server & PostgreSQL health check |
| `POST /api/auth/register` | Public | Create user account (returns JWT) |
| `POST /api/auth/login` | Public | Sign in with email or username |
| `GET /api/auth/me` | Auth | Fetch current signed-in user |
| `GET /api/rooms` | Auth | List rooms owned by signed-in user |
| `POST /api/rooms` | Guest / Auth | Create a room (`default_role: viewer` requires auth) |
| `GET /api/rooms/:id` | Guest / Auth | Fetch room metadata & caller's effective role |
| `PATCH /api/rooms/:id` | Owner | Rename room or toggle `default_role` (pushes WS `4001`) |
| `POST /api/rooms/:id/members` | Owner | Assign `editor` or `viewer` role to a registered user |
| `GET /api/rooms/:id/snapshots` | Guest / Auth | List room version snapshots |
| `POST /api/rooms/:id/snapshots` | Editor / Owner | Save a named snapshot |
| `POST /api/rooms/:id/snapshots/:snapshotId/restore` | Editor / Owner | Restore a snapshot live across connected clients |
| `POST /api/execute` | Editor / Owner | Execute code in OnlineCompiler.io sandbox |
| `WS /ws/:roomId?token=<jwt>` | Guest / Auth | Yjs CRDT sync & Awareness stream with RBAC guard |

---

## Deploying for Free

1. **PostgreSQL:** Provision a free PostgreSQL database on **Neon**, **Supabase**, or **Render PostgreSQL**. Run `server/schema.sql` against it (or run `npm run db:init` pointing `DATABASE_URL` to your cloud DB).
2. **Backend (Render / Railway / Fly.io):**
   - Root directory: `server`
   - Build command: `npm install`
   - Start command: `npm start`
   - Env vars: `DATABASE_URL`, `DATABASE_SSL=true`, `JWT_SECRET`, `ONLINECOMPILER_API_KEY`, `CLIENT_URL=https://your-app.vercel.app`
3. **Frontend (Vercel / Netlify):**
   - Root directory: `client`
   - Build command: `npm run build`
   - Output directory: `dist`
   - Env vars:
     - `VITE_API_URL=https://your-backend.onrender.com`
     - `VITE_WS_URL=wss://your-backend.onrender.com`
