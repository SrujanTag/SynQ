import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Code2,
  Plus,
  LogIn,
  LogOut,
  User,
  Lock,
  Globe,
  Clock,
  Terminal,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import AuthModal from "../components/AuthModal";
import { roomsApi } from "../services/api";
import { LANGUAGES } from "../utils/starterCode";

export default function Home() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState("create");
  const [displayName, setDisplayName] = useState(
    () => localStorage.getItem("synq_username") || ""
  );
  const [roomName, setRoomName] = useState("");
  const [language, setLanguage] = useState("cpp");
  const [defaultRole, setDefaultRole] = useState("editor");
  const [joinInput, setJoinInput] = useState("");
  const [creating, setCreating] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [myRooms, setMyRooms] = useState([]);

  useEffect(() => {
    if (user?.username) {
      setDisplayName(user.username);
      roomsApi
        .listMine()
        .then((data) => setMyRooms(data.rooms || []))
        .catch(() => setMyRooms([]));
    } else {
      setMyRooms([]);
      setDefaultRole("editor");
    }
  }, [user]);

  function persistDisplayName() {
    const clean = displayName.trim() || user?.username || "Guest";
    localStorage.setItem("synq_username", clean);
    return clean;
  }

  async function handleCreateRoom(e) {
    e.preventDefault();
    persistDisplayName();
    setCreating(true);
    try {
      const payload = {
        name: roomName.trim() || "Untitled workspace",
        language,
        seedStarter: true,
      };
      if (user) {
        payload.default_role = defaultRole;
      }
      const data = await roomsApi.create(payload);
      showToast(`Created "${data.room.name}"`, "success");
      navigate(`/room/${data.room.id}`);
    } catch (err) {
      showToast(err?.response?.data?.error || "Failed to create room", "error");
    } finally {
      setCreating(false);
    }
  }

  function handleJoinRoom(e) {
    e.preventDefault();
    persistDisplayName();
    const raw = joinInput.trim();
    if (!raw) {
      showToast("Paste a room ID or link to join", "error");
      return;
    }
    const match = raw.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    const roomId = match ? match[1] : raw;
    navigate(`/room/${roomId}`);
  }

  return (
    <div className="min-h-screen bg-[#14161A] text-[#E6E8EC] flex flex-col">
      {/* Top Bar */}
      <header className="h-14 border-b border-[#2D323D] px-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-[#3B82F6] flex items-center justify-center">
            <Code2 className="w-4 h-4 text-white" />
          </div>
          <span className="font-semibold text-base tracking-tight">SynQ</span>
        </div>

        <div className="flex items-center gap-3">
          {user ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-sm text-[#8F96A3]">
                <User className="w-3.5 h-3.5" />
                {user.username}
              </span>
              <button
                type="button"
                onClick={() => {
                  logout();
                  showToast("Signed out", "info");
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#2D323D] hover:bg-[#1B1E24] text-xs font-medium text-[#E6E8EC]"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => setAuthOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#2D323D] hover:bg-[#1B1E24] text-xs font-medium text-[#E6E8EC]"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign in
            </button>
          )}
        </div>
      </header>

      {/* Main Two-Column Workbench Landing */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
        {/* Left: Product identity & realistic collaborative editor preview */}
        <section className="lg:col-span-7 space-y-6">
          <div className="space-y-3 max-w-xl">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight text-[#E6E8EC]">
              Code together in the browser, with zero setup.
            </h1>
            <p className="text-base text-[#8F96A3] leading-relaxed">
              Open a room, share the link, and edit C++, Java, Python, or JavaScript side by
              side. Every keystroke merges cleanly through Yjs CRDTs, persists to PostgreSQL,
              and runs in a cloud sandbox.
            </p>
          </div>

          {/* Realistic Workbench Preview */}
          <div className="rounded-xl bg-[#1B1E24] border border-[#2D323D] overflow-hidden shadow-xl">
            <div className="h-9 px-3.5 border-b border-[#2D323D] bg-[#171A20] flex items-center justify-between text-xs text-[#8F96A3]">
              <div className="flex items-center gap-2 font-mono">
                <Terminal className="w-3.5 h-3.5 text-[#3B82F6]" />
                <span>two_sum.cpp</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-blue-500/15 text-blue-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                  Srujan
                </span>
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Aarav
                </span>
              </div>
            </div>
            <pre className="p-4 text-[13px] leading-6 font-mono text-[#D6DAE2] overflow-x-auto">
              <code>
                <span className="text-[#8F96A3] select-none mr-4">1</span>
                <span className="text-blue-400">#include</span>{" "}
                <span className="text-emerald-400">&lt;iostream&gt;</span>
                {"\n"}
                <span className="text-[#8F96A3] select-none mr-4">2</span>
                <span className="text-blue-400">#include</span>{" "}
                <span className="text-emerald-400">&lt;unordered_map&gt;</span>
                {"\n"}
                <span className="text-[#8F96A3] select-none mr-4">3</span>
                {"\n"}
                <span className="text-[#8F96A3] select-none mr-4">4</span>
                <span className="text-purple-400">int</span> main() {"{"}
                {"\n"}
                <span className="text-[#8F96A3] select-none mr-4">5</span>
                {"    "}std::unordered_map&lt;<span className="text-purple-400">int</span>,{" "}
                <span className="text-purple-400">int</span>&gt; seen;
                <span className="border-l-2 border-blue-400 ml-0.5 pl-1 text-[11px] bg-blue-500/20 text-blue-200 rounded-r">
                  Srujan
                </span>
                {"\n"}
                <span className="text-[#8F96A3] select-none mr-4">6</span>
                {"    "}std::cout &lt;&lt;{" "}
                <span className="text-emerald-400">"Synced &amp; ready"</span> &lt;&lt;{" "}
                std::endl;
                <span className="border-l-2 border-emerald-400 ml-0.5 pl-1 text-[11px] bg-emerald-500/20 text-emerald-200 rounded-r">
                  Aarav
                </span>
                {"\n"}
                <span className="text-[#8F96A3] select-none mr-4">7</span>
                {"}"}
              </code>
            </pre>
            <div className="px-4 py-2.5 border-t border-[#2D323D] bg-[#14161A] flex items-center justify-between text-xs font-mono">
              <span className="text-emerald-400">stdout: Synced &amp; ready</span>
              <span className="text-[#8F96A3]">exit 0</span>
            </div>
          </div>

          {/* Signed-in user's recent rooms */}
          {myRooms.length > 0 && (
            <div className="space-y-2.5 pt-2">
              <h2 className="text-sm font-semibold text-[#E6E8EC]">Your recent rooms</h2>
              <div className="divide-y divide-[#2D323D] rounded-xl bg-[#1B1E24] border border-[#2D323D]">
                {myRooms.slice(0, 5).map((room) => (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => navigate(`/room/${room.id}`)}
                    className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-[#22262E] first:rounded-t-xl last:rounded-b-xl transition-colors"
                  >
                    <div>
                      <div className="text-sm font-medium text-[#E6E8EC]">{room.name}</div>
                      <div className="text-xs text-[#8F96A3] font-mono mt-0.5">
                        {room.language} · {room.default_role === "viewer" ? "read-only visitors" : "open editors"}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-xs text-[#8F96A3]">
                      <Clock className="w-3.5 h-3.5" />
                      Open
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right: Focused Create / Join Panel */}
        <section className="lg:col-span-5">
          <div className="rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 shadow-xl">
            <div className="grid grid-cols-2 gap-1 p-1 mb-5 rounded-lg bg-[#14161A] border border-[#2D323D]">
              <button
                type="button"
                onClick={() => setTab("create")}
                className={`py-2 text-sm font-medium rounded-md transition-colors ${
                  tab === "create"
                    ? "bg-[#22262E] text-[#E6E8EC]"
                    : "text-[#8F96A3] hover:text-[#E6E8EC]"
                }`}
              >
                New room
              </button>
              <button
                type="button"
                onClick={() => setTab("join")}
                className={`py-2 text-sm font-medium rounded-md transition-colors ${
                  tab === "join"
                    ? "bg-[#22262E] text-[#E6E8EC]"
                    : "text-[#8F96A3] hover:text-[#E6E8EC]"
                }`}
              >
                Join room
              </button>
            </div>

            <div className="mb-4">
              <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                Display name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="How teammates see your cursor"
                className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
              />
            </div>

            {tab === "create" ? (
              <form onSubmit={handleCreateRoom} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                    Room name
                  </label>
                  <input
                    type="text"
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="Pair programming session"
                    maxLength={100}
                    className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                    Starter language
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {LANGUAGES.map((lang) => (
                      <button
                        key={lang.key}
                        type="button"
                        onClick={() => setLanguage(lang.key)}
                        className={`px-3 py-2 rounded-lg border text-left text-sm transition-colors ${
                          language === lang.key
                            ? "border-[#3B82F6] bg-[#3B82F6]/10 text-[#E6E8EC]"
                            : "border-[#2D323D] bg-[#14161A] text-[#8F96A3] hover:text-[#E6E8EC]"
                        }`}
                      >
                        <div className="font-medium">{lang.label}</div>
                        <div className="text-[11px] font-mono opacity-75">{lang.file}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {user ? (
                  <div>
                    <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                      Default access for visitors
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setDefaultRole("editor")}
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium ${
                          defaultRole === "editor"
                            ? "border-[#3B82F6] bg-[#3B82F6]/10 text-[#E6E8EC]"
                            : "border-[#2D323D] bg-[#14161A] text-[#8F96A3]"
                        }`}
                      >
                        <Globe className="w-3.5 h-3.5" />
                        Can edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setDefaultRole("viewer")}
                        className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium ${
                          defaultRole === "viewer"
                            ? "border-[#3B82F6] bg-[#3B82F6]/10 text-[#E6E8EC]"
                            : "border-[#2D323D] bg-[#14161A] text-[#8F96A3]"
                        }`}
                      >
                        <Lock className="w-3.5 h-3.5" />
                        Read-only
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#8F96A3]">
                    Guest rooms open as editable for anyone with the link.{" "}
                    <button
                      type="button"
                      onClick={() => setAuthOpen(true)}
                      className="text-[#3B82F6] hover:underline"
                    >
                      Sign in
                    </button>{" "}
                    if you want read-only visitor controls.
                  </p>
                )}

                <button
                  type="submit"
                  disabled={creating}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-sm font-medium text-white inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  {creating ? "Creating room..." : "Create room"}
                </button>
              </form>
            ) : (
              <form onSubmit={handleJoinRoom} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                    Room ID or invite link
                  </label>
                  <input
                    type="text"
                    value={joinInput}
                    onChange={(e) => setJoinInput(e.target.value)}
                    placeholder="Paste UUID or full room URL"
                    className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm font-mono text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>
                <button
                  type="submit"
                  className="w-full py-2.5 px-4 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-sm font-medium text-white transition-colors"
                >
                  Open room
                </button>
              </form>
            )}
          </div>
        </section>
      </main>

      <AuthModal isOpen={authOpen} onClose={() => setAuthOpen(false)} />
    </div>
  );
}
