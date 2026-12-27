import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createApp } from "./app.js";
import { attachWsServer } from "./wsServer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

const PORT = Number(process.env.PORT || 5000);

let wsHooksRef = null;
const app = createApp({
  wsHooks: {
    notifyRoleChange: (...args) => wsHooksRef?.notifyRoleChange(...args),
    notifyRoomDeleted: (...args) => wsHooksRef?.notifyRoomDeleted?.(...args),
    isHostOnline: (...args) => wsHooksRef?.isHostOnline?.(...args) ?? false,
    requestHostZip: (...args) => wsHooksRef?.requestHostZip?.(...args) ?? false,
    onHostOffline: (...args) => wsHooksRef?.onHostOffline?.(...args) ?? (() => {}),
    restoreRoomText: (...args) => wsHooksRef?.restoreRoomText(...args),
    getActiveDoc: (...args) => wsHooksRef?.getActiveDoc(...args),
    getRoomStateBuffer: (...args) => wsHooksRef?.getRoomStateBuffer(...args),
  },
});

const server = http.createServer(app);
wsHooksRef = attachWsServer(server);

server.listen(PORT, () => {
  console.log(`SynQ unified server listening on http://localhost:${PORT}`);
});
