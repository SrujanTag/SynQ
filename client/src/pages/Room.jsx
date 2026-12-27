import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import * as Y from "yjs";
import { WebsocketProvider } from "y-websocket";
import { IndexeddbPersistence } from "y-indexeddb";
import { Code2, AlertTriangle } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import AuthModal from "../components/AuthModal";
import Navbar from "../components/Navbar";
import Sidebar from "../components/Sidebar";
import CodeEditor from "../components/CodeEditor";
import OutputPanel from "../components/OutputPanel";
import { executeApi, getWsServerUrl, roomsApi } from "../services/api";
import { STARTER_CODE, pickUserColor } from "../utils/starterCode";

export default function Room() {
  const { roomId } = useParams();
  const { user, token, logout } = useAuth();
  const { showToast } = useToast();

  const [displayName, setDisplayName] = useState(
    () => user?.username || localStorage.getItem("synq_username") || ""
  );
  const [nameInput, setNameInput] = useState("");

  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [room, setRoom] = useState(null);
  const [role, setRole] = useState("editor");
  const [isOwner, setIsOwner] = useState(false);
  const [members, setMembers] = useState([]);
  const [snapshots, setSnapshots] = useState([]);

  const [language, setLanguage] = useState("cpp");
  const [lastRun, setLastRun] = useState(null);
  const [stdin, setStdin] = useState("");
  const [activeUsers, setActiveUsers] = useState([]);
  const [connectionStatus, setConnectionStatus] = useState("connecting");
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );
  const [outputOpen, setOutputOpen] = useState(true);
  const [authOpen, setAuthOpen] = useState(false);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [restoringId, setRestoringId] = useState(null);

  const [ySession, setYSession] = useState({ doc: null, provider: null });
  const roleRef = useRef(role);
  roleRef.current = role;

  useEffect(() => {
    if (user?.username) {
      setDisplayName(user.username);
    }
  }, [user]);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  const loadRoomMetadata = useCallback(
    async (notifyIfRoleChanged = false) => {
      try {
        const [roomData, snapData] = await Promise.all([
          roomsApi.get(roomId),
          roomsApi.listSnapshots(roomId),
        ]);
        const prevRole = roleRef.current;
        setRoom(roomData.room);
        setRole(roomData.role);
        setIsOwner(roomData.isOwner);
        setMembers(roomData.members || []);
        setLanguage((curr) => roomData.room.language || curr);
        setSnapshots(snapData.snapshots || []);
        setNotFound(false);

        if (notifyIfRoleChanged && prevRole !== roomData.role) {
          showToast(
            roomData.role === "viewer"
              ? "Your room access changed to Read-only viewer"
              : "Your room access changed to Editor",
            "info"
          );
        }
      } catch (err) {
        if (err?.response?.status === 404) {
          setNotFound(true);
        } else {
          showToast("Could not load room details", "error");
        }
      } finally {
        setLoading(false);
      }
    },
    [roomId, showToast]
  );

  useEffect(() => {
    setLoading(true);
    loadRoomMetadata(false);
  }, [loadRoomMetadata, token]);

  // Initialize Yjs Doc + IndexedDB offline cache + WebSocket provider
  useEffect(() => {
    if (!room || notFound || !displayName) return;

    const doc = new Y.Doc();
    const idb = new IndexeddbPersistence(`synq-room-${roomId}`, doc);
    const provider = new WebsocketProvider(getWsServerUrl(), roomId, doc, {
      params: token ? { token } : {},
      disableBc: true,
    });

    const userColor = pickUserColor(`${displayName}-${roomId}`);
    provider.awareness.setLocalStateField("user", {
      name: displayName,
      color: userColor,
      role: roleRef.current,
    });

    let idbSynced = false;
    let wsSynced = false;

    function maybeSeedStarterCode() {
      if (!idbSynced || !wsSynced) return;
      if (roleRef.current !== "editor") return;
      const yText = doc.getText("monaco");
      const yMeta = doc.getMap("meta");
      if (yText.length === 0 && !yMeta.get("initialized")) {
        const lang = yMeta.get("language") || room.language || "cpp";
        doc.transact(() => {
          yText.insert(0, STARTER_CODE[lang] || "");
          yMeta.set("language", lang);
          yMeta.set("initialized", true);
        });
      }
    }

    idb.on("synced", () => {
      idbSynced = true;
      maybeSeedStarterCode();
    });

    provider.on("sync", (isSynced) => {
      if (isSynced) {
        wsSynced = true;
        maybeSeedStarterCode();
      }
    });

    provider.on("status", ({ status }) => {
      setConnectionStatus(status);
    });

    // Server closes socket with 4001 when owner changes room/member roles live
    provider.on("connection-close", (event) => {
      if (event?.code === 4001) {
        loadRoomMetadata(true);
      }
    });

    // Sync shared room metadata (language + lastRun)
    const yMeta = doc.getMap("meta");
    function syncMeta() {
      const sharedLang = yMeta.get("language");
      if (sharedLang) setLanguage(sharedLang);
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
    syncMeta();
    yMeta.observe(syncMeta);

    // Sync active users from Awareness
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
    syncUsers();
    provider.awareness.on("change", syncUsers);

    setYSession({ doc, provider });

    return () => {
      yMeta.unobserve(syncMeta);
      provider.awareness.off("change", syncUsers);
      provider.destroy();
      idb.destroy();
      doc.destroy();
      setYSession({ doc: null, provider: null });
    };
  }, [room?.id, notFound, displayName, token, roomId, loadRoomMetadata]);

  // Keep Awareness role field in sync if role updates live
  useEffect(() => {
    if (!ySession.provider?.awareness || !displayName) return;
    const prev = ySession.provider.awareness.getLocalState()?.user || {};
    ySession.provider.awareness.setLocalStateField("user", {
      ...prev,
      name: displayName,
      role,
    });
  }, [role, displayName, ySession.provider]);

  function handleLanguageChange(nextLang) {
    if (role !== "editor" || !ySession.doc) return;
    setLanguage(nextLang);
    const yMeta = ySession.doc.getMap("meta");
    ySession.doc.transact(() => {
      yMeta.set("language", nextLang);
    });
  }

  async function handleRunCode() {
    if (role !== "editor" || !ySession.doc) return;
    const code = ySession.doc.getText("monaco").toString();
    if (!code.trim()) {
      showToast("Write some code before running", "error");
      return;
    }

    setOutputOpen(true);
    const yMeta = ySession.doc.getMap("meta");
    yMeta.set("lastRun", {
      isRunning: true,
      ranBy: displayName,
      language,
      stdout: "",
      stderr: "",
      exitCode: null,
      timestamp: Date.now(),
    });

    try {
      const result = await executeApi.run({
        roomId,
        language,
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
        language,
        isRunning: false,
        ranBy: displayName,
        timestamp: Date.now(),
      });
      showToast(msg, "error");
    }
  }

  async function handleCopyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showToast("Room link copied to clipboard", "success");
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

  async function handleToggleDefaultRole(nextDefaultRole) {
    if (!room || room.default_role === nextDefaultRole) return;
    try {
      const data = await roomsApi.update(roomId, { default_role: nextDefaultRole });
      setRoom(data.room);
      showToast(
        nextDefaultRole === "viewer"
          ? "Visitors are now read-only"
          : "Visitors can now edit",
        "success"
      );
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not update room access", "error");
    }
  }

  async function handleAssignMember(identifier, nextRole) {
    try {
      const data = await roomsApi.setMemberRole(roomId, { identifier, role: nextRole });
      setMembers(data.members || []);
      showToast(`Set ${data.member.username} as ${nextRole}`, "success");
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not update user role", "error");
    }
  }

  async function handleSaveSnapshot(label) {
    setSavingSnapshot(true);
    try {
      const data = await roomsApi.createSnapshot(roomId, {
        label,
        createdBy: displayName,
      });
      setSnapshots((prev) => [data.snapshot, ...prev]);
      showToast(`Saved snapshot "${data.snapshot.label}"`, "success");
    } catch (err) {
      showToast(err?.response?.data?.error || "Failed to save snapshot", "error");
    } finally {
      setSavingSnapshot(false);
    }
  }

  async function handleRestoreSnapshot(snapshotId) {
    setRestoringId(snapshotId);
    try {
      const data = await roomsApi.restoreSnapshot(roomId, snapshotId);
      showToast(`Restored "${data.snapshot.label}" for everyone`, "success");
    } catch (err) {
      showToast(err?.response?.data?.error || "Failed to restore snapshot", "error");
    } finally {
      setRestoringId(null);
    }
  }

  // Ask guest for a display name if none saved yet
  if (!displayName) {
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

  if (loading) {
    return (
      <div className="min-h-screen bg-[#14161A] flex items-center justify-center text-sm text-[#8F96A3]">
        Loading workspace...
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
            This room link is invalid or no longer exists. Double-check the ID or create a new
            workspace.
          </p>
          <Link
            to="/"
            className="inline-block px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-sm font-medium text-white"
          >
            Back to Home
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
        role={role}
        language={language}
        onLanguageChange={handleLanguageChange}
        onRenameRoom={handleRenameRoom}
        connectionStatus={connectionStatus}
        isOnline={isOnline}
        isRunning={Boolean(lastRun?.isRunning)}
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
          <Sidebar
            activeUsers={activeUsers}
            role={role}
            isOwner={isOwner}
            defaultRole={room.default_role}
            members={members}
            onToggleDefaultRole={handleToggleDefaultRole}
            onAssignMember={handleAssignMember}
            snapshots={snapshots}
            onSaveSnapshot={handleSaveSnapshot}
            onRestoreSnapshot={handleRestoreSnapshot}
            savingSnapshot={savingSnapshot}
            restoringId={restoringId}
          />
        )}

        <main className="flex-1 min-w-0 flex flex-col min-h-0">
          <CodeEditor
            doc={ySession.doc}
            provider={ySession.provider}
            language={language}
            readOnly={role === "viewer"}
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
        </main>
      </div>

      <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} />
    </div>
  );
}
