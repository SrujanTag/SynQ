import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { createApp } from "./app.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

const PORT = Number(process.env.PORT || 5000);
const app = createApp();
const server = http.createServer(app);

server.listen(PORT, () => {
  console.log(`SynQ server listening on http://localhost:${PORT}`);
});
