import axios from "axios";

export const API_BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");

export const api = axios.create({
  baseURL: `${API_BASE}/api`,
  headers: { "Content-Type": "application/json" },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("synq_token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const url = error?.config?.url || "";
    const isAuthAttempt =
      url.includes("/auth/login") || url.includes("/auth/register");
    if (status === 401 && !isAuthAttempt) {
      localStorage.removeItem("synq_token");
      window.dispatchEvent(new CustomEvent("synq:unauthorized"));
    }
    return Promise.reject(error);
  }
);

export function getWsServerUrl() {
  const configured = (import.meta.env.VITE_WS_URL || "").replace(/\/$/, "");
  if (configured) {
    return `${configured}/ws`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}

export function getDownloadZipUrl(roomId, token) {
  const base = API_BASE || "";
  const qs = token ? `?token=${encodeURIComponent(token)}` : "";
  return `${base}/api/rooms/${roomId}/export${qs}`;
}

export function getExportUploadUrl(roomId, exportId) {
  const base = API_BASE || window.location.origin;
  return `${base}/api/rooms/${roomId}/export/${exportId}`;
}

export const authApi = {
  register: (payload) => api.post("/auth/register", payload).then((r) => r.data),
  login: (payload) => api.post("/auth/login", payload).then((r) => r.data),
  me: () => api.get("/auth/me").then((r) => r.data),
};

export const roomsApi = {
  listMine: () => api.get("/rooms").then((r) => r.data),
  create: (payload) => api.post("/rooms", payload).then((r) => r.data),
  get: (roomId) => api.get(`/rooms/${roomId}`).then((r) => r.data),
  update: (roomId, payload) => api.patch(`/rooms/${roomId}`, payload).then((r) => r.data),
  delete: (roomId) => api.delete(`/rooms/${roomId}`).then((r) => r.data),
  setMemberRole: (roomId, payload) =>
    api.post(`/rooms/${roomId}/members`, payload).then((r) => r.data),
  removeMember: (roomId, userId) =>
    api.delete(`/rooms/${roomId}/members/${userId}`).then((r) => r.data),
  listSnapshots: (roomId) =>
    api.get(`/rooms/${roomId}/snapshots`).then((r) => r.data),
  createSnapshot: (roomId, payload) =>
    api.post(`/rooms/${roomId}/snapshots`, payload).then((r) => r.data),
  restoreSnapshot: (roomId, snapshotId) =>
    api.post(`/rooms/${roomId}/snapshots/${snapshotId}/restore`).then((r) => r.data),
};

export const executeApi = {
  run: (payload) => api.post("/execute", payload).then((r) => r.data),
};
