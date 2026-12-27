import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import {
  Code2,
  AlertTriangle,
  Lock,
  FolderOpen,
  WifiOff,
  Laptop,
  ArrowLeft,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import AuthModal from "../components/AuthModal";
import ShareModal from "../components/ShareModal";
import Navbar from "../components/Navbar";
import FileExplorer from "../components/FileExplorer";
import EditorTabs from "../components/EditorTabs";
import CodeEditor from "../components/CodeEditor";
import OutputPanel from "../components/OutputPanel";
import {
  executeApi,
  getDownloadZipUrl,
  getExportUploadUrl,
  getWsServerUrl,
  roomsApi,
} from "../services/api";
import { pickUserColor } from "../utils/starterCode";
import {
  getMonacoLanguageForPath,
  getRunnableLanguageForPath,
} from "../utils/fileTypes";

const MESSAGE_RPC = 100;

function sendRpcFrame(provider, payload) {
  const ws = provider?.ws;
  if (!ws || ws.readyState !== 1) return false;
  try {
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MESSAGE_RPC);
    encoding.writeVarString(encoder, JSON.stringify(payload));
    ws.send(encoding.toUint8Array(encoder));
    return true;
  } catch {
    return false;
  }
}

export default function Room() {
  const { roomId } = useParams();
  const navigate = useNavigate();
  const { user, token, loading: authLoading, logout } = useAuth();
  const { showToast } = useToast();

  const isDesktop = Boolean(window.synqDesktop?.isDesktop);

  const [displayName, setDisplayName] = useState(
    () => user?.username || localStorage.getItem("synq_username") || ""
  );
  const [nameInput, setNameInput] = useState("");

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);

  const [room, setRoom] = useState(null);
  const [role, setRole] = useState("viewer");
  const [isOwner, setIsOwner] = useState(false);

  const [hostOnline, setHostOnline] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [flatTree, setFlatTree] = useState({});
  const [openTabs, setOpenTabs] = useState([]);
  const [activeFile, setActiveFile] = useState(null);
  const [activeYText, setActiveYText] = useState(null);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileError, setFileError] = useState("");
  const [isHostingLocal, setIsHostingLocal] = useState(false);

  const [lastRun, setLastRun] = useState(null);
  const [stdin, setStdin] = useState("");
  const [activeUsers, setActiveUsers] = useState([]);
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [outputOpen, setOutputOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const [ySession, setYSession] = useState({ doc: null, provider: null });

  const roleRef = useRef(role);
  roleRef.current = role;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;
  const isOwnerRef = useRef(isOwner);
  isOwnerRef.current = isOwner;
  const activeFileRef = useRef(activeFile);
  activeFileRef.current = activeFile;
  const isHostingLocalRef = useRef(isHostingLocal);
  isHostingLocalRef.current = isHostingLocal;

  // Host-side debounced disk write-back observers + last-written content map (echo suppression)
  const fileObserversRef = useRef(new Map());
  const writeTimersRef = useRef(new Map());
  const lastWrittenContentRef = useRef(new Map());
  const linkedFolderInfoRef = useRef(null);

  useEffect(() => {
    if (user?.username) {
      setDisplayName(user.username);
      localStorage.setItem("synq_username", user.username);
    }
  }, [user]);

  const cleanupHostObservers = useCallback(() => {
    for (const timer of writeTimersRef.current.values()) {
      clearTimeout(timer);
    }
    writeTimersRef.current.clear();
    for (const { yText, fn } of fileObserversRef.current.values()) {
      try {
        yText.unobserve(fn);
      } catch {
        // ignore
      }
    }
    fileObserversRef.current.clear();
    lastWrittenContentRef.current.clear();
  }, []);

  const attachHostWriteBack = useCallback((relPath, yText) => {
    if (!isDesktop || !yText) return;
    if (fileObserversRef.current.has(relPath)) return;

    const fn = (_event, tr) => {
      if (tr?.origin === "host-disk-sync" || tr?.origin === "host-load") return;
      const existing = writeTimersRef.current.get(relPath);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        writeTimersRef.current.delete(relPath);
        const content = yText.toString();
        lastWrittenContentRef.current.set(relPath, content);
        window.synqDesktop
          ?.writeFile(relPath, content)
          .catch((err) => console.error("Disk write failed:", err));
      }, 250);
      writeTimersRef.current.set(relPath, timer);
    };
    yText.observe(fn);
    fileObserversRef.current.set(relPath, { yText, fn });
  }, [isDesktop]);

  const detachHostWriteBack = useCallback((relPath) => {
    const timer = writeTimersRef.current.get(relPath);
    if (timer) {
      clearTimeout(timer);
      writeTimersRef.current.delete(relPath);
    }
    const entry = fileObserversRef.current.get(relPath);
    if (entry) {
      try {
        entry.yText.unobserve(entry.fn);
      } catch {
        // ignore
      }
      fileObserversRef.current.delete(relPath);
    }
  }, []);

  const loadRoomMetadata = useCallback(
    async (notifyIfRoleChanged = false) => {
      if (authLoading) return;
      try {
        const roomData = await roomsApi.get(roomId);
        const prevRole = roleRef.current;
        setRoom(roomData.room);
        setRole(roomData.role);
        setIsOwner(roomData.isOwner);
        setHostOnline(Boolean(roomData.hostOnline));
        if (roomData.room.host_folder_name) {
          setFolderName(roomData.room.host_folder_name);
        }
        setNotFound(false);
        setAccessDenied(false);

        if (notifyIfRoleChanged && prevRole !== roomData.role) {
          showToast(
            roomData.role === "viewer"
              ? "Your access changed to Read-only viewer"
              : "Your access changed to Editor",
            "info"
          );
        }
      } catch (err) {
        const status = err?.response?.status;
        if (status === 404) {
          setNotFound(true);
        } else if (status === 403) {
          if (!tokenRef.current) {
            navigate(`/login?next=${encodeURIComponent(`/room/${roomId}`)}`, {
              replace: true,
            });
            return;
          }
          setAccessDenied(true);
        } else {
          showToast("Could not load room details", "error");
        }
      } finally {
        setLoading(false);
      }
    },
    [authLoading, navigate, roomId, showToast]
  );

  useEffect(() => {
    setLoading(true);
    loadRoomMetadata(false);
  }, [loadRoomMetadata, token]);

  // Connect Yjs Doc + WebsocketProvider + MESSAGE_RPC (100) handler
  useEffect(() => {
    if (!room || notFound || accessDenied || !displayName) return;

    const doc = new Y.Doc();
    const provider = new WebsocketProvider(getWsServerUrl(), roomId, doc, {
      params: token ? { token } : {},
      disableBc: true,
    });

    const userColor = pickUserColor(`${displayName}-${roomId}`);
    provider.awareness.setLocalStateField("user", {
      name: displayName,
      color: userColor,
      role: roleRef.current,
      activeFile: activeFileRef.current,
    });

    const yMeta = doc.getMap("meta");
    const yTree = doc.getMap("tree");
    const yFiles = doc.getMap("files");

    async function handleHostFileRequest(relPath) {
      if (!isOwnerRef.current || !isDesktop || !isHostingLocalRef.current) return;
      try {
        const res = await window.synqDesktop.readFile(relPath);
        if (res?.binary) {
          sendRpcFrame(provider, {
            type: "fs:error",
            path: relPath,
            message: `${relPath} is a binary file and cannot be edited`,
          });
          return;
        }
        if (res?.tooLarge) {
          sendRpcFrame(provider, {
            type: "fs:error",
            path: relPath,
            message: `${relPath} is larger than 1 MB and cannot be opened in the editor`,
          });
          return;
        }
        if (typeof res?.content === "string") {
          let targetText = yFiles.get(relPath);
          if (!targetText) {
            doc.transact(() => {
              targetText = new Y.Text();
              targetText.insert(0, res.content);
              yFiles.set(relPath, targetText);
            }, "host-load");
          }
          attachHostWriteBack(relPath, targetText);
        }
      } catch (err) {
        sendRpcFrame(provider, {
          type: "fs:error",
          path: relPath,
          message: err?.message || `Could not read ${relPath}`,
        });
      }
    }

    async function handleHostFsMutation(msg) {
      if (!isOwnerRef.current || !isDesktop || !isHostingLocalRef.current) return;
      try {
        if (msg.type === "fs:create") {
          const res = await window.synqDesktop.createEntry(msg.path, msg.entryType);
          sendRpcFrame(provider, { type: "host:tree-sync", tree: res.tree });
        } else if (msg.type === "fs:rename") {
          const oldPrefix = `${msg.oldPath}/`;
          const movedEntries = [];
          if (yFiles.has(msg.oldPath)) {
            movedEntries.push({
              oldKey: msg.oldPath,
              newKey: msg.newPath,
              content: yFiles.get(msg.oldPath).toString(),
            });
          }
          for (const key of Array.from(yFiles.keys())) {
            if (key.startsWith(oldPrefix)) {
              movedEntries.push({
                oldKey: key,
                newKey: `${msg.newPath}/${key.slice(oldPrefix.length)}`,
                content: yFiles.get(key).toString(),
              });
            }
          }
          for (const m of movedEntries) detachHostWriteBack(m.oldKey);
          const res = await window.synqDesktop.renameEntry(msg.oldPath, msg.newPath);
          doc.transact(() => {
            for (const m of movedEntries) {
              yFiles.delete(m.oldKey);
              const nextText = new Y.Text();
              nextText.insert(0, m.content);
              yFiles.set(m.newKey, nextText);
              attachHostWriteBack(m.newKey, nextText);
            }
          }, "host-load");
          sendRpcFrame(provider, { type: "host:tree-sync", tree: res.tree });
        } else if (msg.type === "fs:delete") {
          detachHostWriteBack(msg.path);
          const res = await window.synqDesktop.deleteEntry(msg.path);
          doc.transact(() => {
            yFiles.delete(msg.path);
            const prefix = `${msg.path}/`;
            for (const key of Array.from(yFiles.keys())) {
              if (key.startsWith(prefix)) {
                detachHostWriteBack(key);
                yFiles.delete(key);
              }
            }
          }, "host-load");
          sendRpcFrame(provider, { type: "host:tree-sync", tree: res.tree });
        }
      } catch (err) {
        sendRpcFrame(provider, {
          type: "fs:error",
          message: err?.message || "Filesystem operation failed on host",
        });
      }
    }

    // Register official y-websocket custom message handler for MESSAGE_RPC = 100
    provider.messageHandlers[MESSAGE_RPC] = (_encoder, decoder) => {
      let msg;
      try {
        msg = JSON.parse(decoding.readVarString(decoder));
      } catch {
        return;
      }
      if (!msg?.type) return;

      if (msg.type === "file:request" && msg.path) {
        handleHostFileRequest(msg.path);
      } else if (
        msg.type === "fs:create" ||
        msg.type === "fs:rename" ||
        msg.type === "fs:delete"
      ) {
        handleHostFsMutation(msg);
      } else if (msg.type === "project:zip-request" && msg.exportId) {
        if (isOwnerRef.current && isDesktop && isHostingLocalRef.current) {
          const uploadUrl = getExportUploadUrl(roomId, msg.exportId);
          window.synqDesktop
            .uploadProjectZip(uploadUrl, tokenRef.current)
            .catch((err) => showToast(err?.message || "Export upload failed", "error"));
        }
      } else if (msg.type === "fs:error" && msg.message) {
        showToast(msg.message, "error");
        if (msg.path && msg.path === activeFileRef.current) {
          setLoadingFile(false);
          setFileError(msg.message);
        }
      } else if (msg.type === "host:offline") {
        setHostOnline(false);
        setFlatTree({});
        setOpenTabs([]);
        setActiveFile(null);
        setActiveYText(null);
        setLoadingFile(false);
        showToast("Host disconnected — room is now offline", "info");
      }
    };

    // Automatically re-register host if WebSocket reconnects while folder is linked
    provider.on("status", ({ status }) => {
      if (
        status === "connected" &&
        isOwnerRef.current &&
        isDesktop &&
        isHostingLocalRef.current &&
        linkedFolderInfoRef.current
      ) {
        sendRpcFrame(provider, {
          type: "host:register",
          folderName: linkedFolderInfoRef.current.folderName,
          hostName: displayNameRef.current || "Host",
          tree: linkedFolderInfoRef.current.tree,
        });
      }
    });

    provider.on("connection-close", (event) => {
      if (event?.code === 4001) {
        loadRoomMetadata(true);
      } else if (event?.code === 4002) {
        showToast("This room was deleted by the owner", "info");
        navigate("/", { replace: true });
      }
    });

    function syncMeta() {
      const onlineVal = yMeta.get("hostOnline");
      if (typeof onlineVal === "boolean") {
        setHostOnline(onlineVal);
      }
      const sharedFolder = yMeta.get("folderName");
      if (typeof sharedFolder === "string" && sharedFolder) {
        setFolderName(sharedFolder);
      }
      const sharedRun = yMeta.get("lastRun");
      if (sharedRun) {
        const isStaleRun =
          sharedRun.isRunning &&
          typeof sharedRun.timestamp === "number" &&
          Date.now() - sharedRun.timestamp > 30_000;
        setLastRun(
          isStaleRun
            ? {
                ...sharedRun,
                isRunning: false,
                stderr: sharedRun.stderr || "Previous run interrupted",
              }
            : sharedRun
        );
      }
    }

    function syncTree() {
      const next = {};
      yTree.forEach((val, key) => {
        next[key] = val;
      });
      setFlatTree(next);
      setOpenTabs((prev) => prev.filter((p) => next[p]?.type === "file"));
      if (activeFileRef.current && next[activeFileRef.current]?.type !== "file") {
        setActiveFile(null);
        setActiveYText(null);
      }
    }

    function syncFiles() {
      const current = activeFileRef.current;
      if (current && yFiles.has(current)) {
        const txt = yFiles.get(current);
        setActiveYText(txt);
        setLoadingFile(false);
      }
    }

    function syncUsers() {
      const list = [];
      provider.awareness.getStates().forEach((state, clientId) => {
        if (state?.user) {
          list.push({
            clientId,
            ...state.user,
            isSelf: clientId === doc.clientID,
          });
        }
      });
      setActiveUsers(list);
    }

    syncMeta();
    syncTree();
    syncFiles();
    syncUsers();

    yMeta.observe(syncMeta);
    yTree.observe(syncTree);
    yFiles.observe(syncFiles);
    provider.awareness.on("change", syncUsers);

    setYSession({ doc, provider });

    return () => {
      cleanupHostObservers();
      if (isDesktop && isHostingLocalRef.current) {
        window.synqDesktop?.unlinkFolder?.().catch(() => {});
        linkedFolderInfoRef.current = null;
      }
      yMeta.unobserve(syncMeta);
      yTree.unobserve(syncTree);
      yFiles.unobserve(syncFiles);
      provider.awareness.off("change", syncUsers);
      provider.destroy();
      doc.destroy();
      setYSession({ doc: null, provider: null });
    };
  }, [
    room?.id,
    notFound,
    accessDenied,
    displayName,
    token,
    roomId,
    isDesktop,
    attachHostWriteBack,
    detachHostWriteBack,
    cleanupHostObservers,
    loadRoomMetadata,
    navigate,
    showToast,
  ]);

  // Keep Awareness role & activeFile updated live
  useEffect(() => {
    if (!ySession.provider?.awareness || !displayName) return;
    const prev = ySession.provider.awareness.getLocalState()?.user || {};
    ySession.provider.awareness.setLocalStateField("user", {
      ...prev,
      name: displayName,
      role,
      activeFile,
    });
  }, [role, activeFile, displayName, ySession.provider]);

  // Listen for external disk edits from Electron chokidar watcher when hosting
  useEffect(() => {
    if (!isDesktop || !isHostingLocal || !ySession.doc || !ySession.provider) return;
    const unsubscribe = window.synqDesktop.onDiskEvent((evt) => {
      const doc = ySession.doc;
      const yFiles = doc.getMap("files");

      if (evt.tree) {
        sendRpcFrame(ySession.provider, { type: "host:tree-sync", tree: evt.tree });
      }
      if (evt.event === "change" && typeof evt.content === "string" && yFiles.has(evt.path)) {
        if (lastWrittenContentRef.current.get(evt.path) === evt.content) {
          return;
        }
        const yText = yFiles.get(evt.path);
        if (yText.toString() !== evt.content) {
          doc.transact(() => {
            yText.delete(0, yText.length);
            yText.insert(0, evt.content);
          }, "host-disk-sync");
        }
      } else if (evt.event === "unlink" || evt.event === "unlinkDir") {
        detachHostWriteBack(evt.path);
        lastWrittenContentRef.current.delete(evt.path);
      }
    });
    return () => unsubscribe?.();
  }, [isDesktop, isHostingLocal, ySession.doc, ySession.provider, detachHostWriteBack]);

  async function handleLinkFolder() {
    if (!isDesktop || !ySession.provider) return;
    try {
      const info = await window.synqDesktop.pickFolder();
      if (!info) return;
      cleanupHostObservers();
      linkedFolderInfoRef.current = info;
      setIsHostingLocal(true);
      isHostingLocalRef.current = true;
      setFolderName(info.folderName);
      sendRpcFrame(ySession.provider, {
        type: "host:register",
        folderName: info.folderName,
        hostName: displayNameRef.current || "Host",
        tree: info.tree,
      });
      setOpenTabs([]);
      setActiveFile(null);
      setActiveYText(null);
      showToast(`Hosting "${info.folderName}" live`, "success");
    } catch (err) {
      showToast(err?.message || "Could not link local folder", "error");
    }
  }

  function handleSelectFile(filePath) {
    setOpenTabs((prev) => (prev.includes(filePath) ? prev : [...prev, filePath]));
    setActiveFile(filePath);
    activeFileRef.current = filePath;
    setFileError("");

    const doc = ySession.doc;
    if (!doc) return;
    const yFiles = doc.getMap("files");

    if (yFiles.has(filePath)) {
      setActiveYText(yFiles.get(filePath));
      setLoadingFile(false);
    } else {
      setActiveYText(null);
      setLoadingFile(true);
      const sent = sendRpcFrame(ySession.provider, {
        type: "file:request",
        path: filePath,
      });
      if (!sent) {
        setLoadingFile(false);
        setFileError("Connection lost — reconnect to load this file.");
      }
    }
  }

  function handleCloseTab(filePath) {
    setOpenTabs((prev) => {
      const idx = prev.indexOf(filePath);
      const next = prev.filter((p) => p !== filePath);
      if (activeFile === filePath) {
        const replacement = next[idx] || next[idx - 1] || null;
        setActiveFile(replacement);
        activeFileRef.current = replacement;
        if (replacement && ySession.doc) {
          const txt = ySession.doc.getMap("files").get(replacement) || null;
          setActiveYText(txt);
          setLoadingFile(!txt);
          if (!txt) {
            sendRpcFrame(ySession.provider, { type: "file:request", path: replacement });
          }
        } else {
          setActiveYText(null);
          setLoadingFile(false);
        }
      }
      return next;
    });
  }

  function handleCreateEntry(relPath, entryType) {
    if (role !== "editor" || !ySession.provider) return;
    sendRpcFrame(ySession.provider, {
      type: "fs:create",
      path: relPath,
      entryType,
    });
  }

  function handleRenameEntry(oldPath, newPath) {
    if (role !== "editor" || !ySession.provider) return;
    sendRpcFrame(ySession.provider, {
      type: "fs:rename",
      oldPath,
      newPath,
    });
    setOpenTabs((prev) => prev.map((p) => (p === oldPath ? newPath : p)));
    if (activeFile === oldPath) {
      setActiveFile(newPath);
      activeFileRef.current = newPath;
    }
  }

  function handleDeleteEntry(relPath) {
    if (role !== "editor" || !ySession.provider) return;
    sendRpcFrame(ySession.provider, {
      type: "fs:delete",
      path: relPath,
    });
  }

  const activeMonacoLang = useMemo(
    () => getMonacoLanguageForPath(activeFile, room?.language || "plaintext"),
    [activeFile, room?.language]
  );

  const activeRunnerLang = useMemo(
    () => getRunnableLanguageForPath(activeFile),
    [activeFile]
  );

  async function handleRunCode() {
    if (role !== "editor" || !activeYText || !activeRunnerLang || !ySession.doc) {
      if (!activeRunnerLang) {
        showToast("Open a C++, Java, Python, or JavaScript file to run", "info");
      }
      return;
    }
    const code = activeYText.toString();
    if (!code.trim()) {
      showToast("This file is empty", "error");
      return;
    }

    setOutputOpen(true);
    const yMeta = ySession.doc.getMap("meta");
    yMeta.set("lastRun", {
      isRunning: true,
      ranBy: displayName,
      language: activeRunnerLang,
      stdout: "",
      stderr: "",
      exitCode: null,
      timestamp: Date.now(),
    });

    try {
      const result = await executeApi.run({
        roomId,
        language: activeRunnerLang,
        code,
        stdin,
      });
      yMeta.set("lastRun", {
        ...result,
        isRunning: false,
        ranBy: displayName,
        timestamp: Date.now(),
      });
    } catch (err) {
      const msg = err?.response?.data?.error || "Code execution failed";
      yMeta.set("lastRun", {
        stdout: "",
        stderr: msg,
        exitCode: 1,
        language: activeRunnerLang,
        isRunning: false,
        ranBy: displayName,
        timestamp: Date.now(),
      });
      showToast(msg, "error");
    }
  }

  function handleDownloadZip() {
    const url = getDownloadZipUrl(roomId, token);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${folderName || room?.name || "synq-project"}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Room link copied", "success");
    } catch {
      showToast("Copy failed — copy the URL from your address bar", "error");
    }
  }

  async function handleRenameRoom(newName) {
    try {
      const data = await roomsApi.update(roomId, { name: newName });
      setRoom(data.room);
      showToast("Room renamed", "success");
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not rename room", "error");
    }
  }

  // Guest name prompt for public shared links
  if (!displayName && !loading && !authLoading && !accessDenied && !notFound) {
    return (
      <div className="min-h-screen bg-[#14161A] flex items-center justify-center px-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = nameInput.trim() || "Guest";
            localStorage.setItem("synq_username", clean);
            setDisplayName(clean);
          }}
          className="w-full max-w-sm rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 space-y-4 shadow-xl"
        >
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-md bg-[#3B82F6] flex items-center justify-center">
              <Code2 className="w-4 h-4 text-white" />
            </div>
            <h1 className="text-base font-semibold text-[#E6E8EC]">Join SynQ room</h1>
          </div>
          <p className="text-xs text-[#8F96A3]">
            Pick a display name so collaborators recognize your live cursor.
          </p>
          <input
            type="text"
            autoFocus
            required
            maxLength={40}
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            placeholder="Your name"
            className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
          />
          <button
            type="submit"
            className="w-full py-2.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-sm font-medium text-white"
          >
            Enter room
          </button>
        </form>
      </div>
    );
  }

  if (loading || authLoading) {
    return (
      <div className="min-h-screen bg-[#14161A] flex items-center justify-center text-sm text-[#8F96A3]">
        Loading room...
      </div>
    );
  }

  if (accessDenied) {
    return (
      <div className="min-h-screen bg-[#14161A] flex items-center justify-center px-4">
        <div className="max-w-md w-full rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 text-center space-y-4">
          <Lock className="w-8 h-8 text-amber-400 mx-auto" />
          <h1 className="text-lg font-semibold text-[#E6E8EC]">Access required</h1>
          <p className="text-sm text-[#8F96A3]">
            This room is restricted. Ask the room owner to invite your account or open the
            link permissions.
          </p>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-sm font-medium text-white"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  if (notFound || !room) {
    return (
      <div className="min-h-screen bg-[#14161A] flex items-center justify-center px-4">
        <div className="max-w-md w-full rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 text-center space-y-4">
          <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
          <h1 className="text-lg font-semibold text-[#E6E8EC]">Room not found</h1>
          <p className="text-sm text-[#8F96A3]">
            This room link is invalid or the room was deleted.
          </p>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-sm font-medium text-white"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#14161A]">
      <Navbar
        roomName={room.name}
        isOwner={isOwner}
        isDesktop={isDesktop}
        role={role}
        hostOnline={hostOnline}
        folderName={folderName}
        onLinkFolder={handleLinkFolder}
        onOpenPermissions={() => setShareOpen(true)}
        onDownloadZip={handleDownloadZip}
        onRenameRoom={handleRenameRoom}
        isRunning={Boolean(lastRun?.isRunning)}
        canRun={Boolean(hostOnline && activeYText && activeRunnerLang)}
        onRun={handleRunCode}
        onCopyLink={handleCopyLink}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        user={user}
        onOpenAuth={() => setAuthOpen(true)}
        onLogout={() => {
          logout();
          showToast("Signed out", "info");
        }}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {sidebarOpen && (
          <FileExplorer
            folderName={folderName || room.name}
            flatTree={flatTree}
            activeFile={activeFile}
            onSelectFile={handleSelectFile}
            canEdit={role === "editor" && hostOnline}
            hostOnline={hostOnline}
            onCreateEntry={handleCreateEntry}
            onRenameEntry={handleRenameEntry}
            onDeleteEntry={handleDeleteEntry}
            onDownloadZip={handleDownloadZip}
            activeUsers={activeUsers}
            role={role}
            isOwner={isOwner}
          />
        )}

        <main className="flex-1 min-w-0 flex flex-col min-h-0 bg-[#14161A]">
          {!hostOnline ? (
            <div className="flex-1 flex items-center justify-center px-6">
              <div className="max-w-md w-full rounded-xl bg-[#1B1E24] border border-[#2D323D] p-7 text-center space-y-4">
                {isOwner && isDesktop ? (
                  <>
                    <FolderOpen className="w-10 h-10 text-[#3B82F6] mx-auto" />
                    <h1 className="text-lg font-semibold text-[#E6E8EC]">
                      Link a project folder to go live
                    </h1>
                    <p className="text-sm text-[#8F96A3] leading-relaxed">
                      Choose a folder on your computer. Collaborators will browse and edit
                      files directly inside that folder, and the room goes offline when you
                      close SynQ Desktop.
                    </p>
                    <button
                      type="button"
                      onClick={handleLinkFolder}
                      className="px-4 py-2.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-sm font-medium text-white inline-flex items-center gap-2"
                    >
                      <FolderOpen className="w-4 h-4" />
                      Choose folder on this PC
                    </button>
                  </>
                ) : isOwner ? (
                  <>
                    <Laptop className="w-10 h-10 text-[#3B82F6] mx-auto" />
                    <h1 className="text-lg font-semibold text-[#E6E8EC]">
                      Open this room in SynQ Desktop to host
                    </h1>
                    <p className="text-sm text-[#8F96A3] leading-relaxed">
                      Only the desktop app can link a local folder from your computer. Launch
                      SynQ Desktop, sign in, and open this room to start sharing your project.
                    </p>
                    <code className="block px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-xs font-mono text-[#C9CED8]">
                      cd electron &amp;&amp; npm start
                    </code>
                    <Link
                      to="/"
                      className="inline-flex items-center gap-1.5 text-xs text-[#3B82F6] hover:underline pt-1"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to dashboard
                    </Link>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-10 h-10 text-[#8F96A3] mx-auto" />
                    <h1 className="text-lg font-semibold text-[#E6E8EC]">Host is offline</h1>
                    <p className="text-sm text-[#8F96A3] leading-relaxed">
                      This room goes live automatically as soon as the owner opens the project
                      folder in SynQ Desktop.
                    </p>
                    <Link
                      to="/"
                      className="inline-flex items-center gap-1.5 text-xs text-[#3B82F6] hover:underline pt-1"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      Back to dashboard
                    </Link>
                  </>
                )}
              </div>
            </div>
          ) : (
            <>
              <EditorTabs
                openTabs={openTabs}
                activeFile={activeFile}
                onSelectTab={handleSelectFile}
                onCloseTab={handleCloseTab}
              />

              <CodeEditor
                yText={activeYText}
                provider={ySession.provider}
                filePath={activeFile}
                language={activeMonacoLang}
                readOnly={role === "viewer"}
                loadingFile={loadingFile}
                fileError={fileError}
                onRunShortcut={handleRunCode}
              />

              <OutputPanel
                lastRun={lastRun}
                stdin={stdin}
                onStdinChange={setStdin}
                readOnly={role === "viewer"}
                open={outputOpen}
                onToggleOpen={() => setOutputOpen((v) => !v)}
              />
            </>
          )}
        </main>
      </div>

      <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} />
      <ShareModal
        isOpen={shareOpen}
        room={room}
        ownerName={user?.username}
        onClose={() => setShareOpen(false)}
        onRoomUpdated={(updated) => setRoom((prev) => ({ ...prev, ...updated }))}
      />
    </div>
  );
}
