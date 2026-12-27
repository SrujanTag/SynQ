import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Code2,
  Plus,
  LogOut,
  User,
  Folder,
  Shield,
  Pencil,
  Trash2,
  ExternalLink,
  Laptop,
  Lock,
  Eye,
  Edit3,
  X,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";
import ShareModal from "../components/ShareModal";
import { roomsApi } from "../services/api";
import { LANGUAGES } from "../utils/starterCode";

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleDateString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
}

function AccessBadge({ defaultRole }) {
  if (defaultRole === "none") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-[#8F96A3]">
        <Lock className="w-3 h-3" />
        Restricted
      </span>
    );
  }
  if (defaultRole === "viewer") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
        <Eye className="w-3 h-3" />
        View link
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-blue-300">
      <Edit3 className="w-3 h-3" />
      Edit link
    </span>
  );
}

export default function Dashboard() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { showToast } = useToast();

  const [ownedRooms, setOwnedRooms] = useState([]);
  const [sharedRooms, setSharedRooms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [joinInput, setJoinInput] = useState("");

  const [createOpen, setCreateOpen] = useState(false);
  const [newRoomName, setNewRoomName] = useState("");
  const [newLanguage, setNewLanguage] = useState("javascript");
  const [newAccess, setNewAccess] = useState("none");
  const [creating, setCreating] = useState(false);

  const [shareRoom, setShareRoom] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  const [renameDraft, setRenameDraft] = useState("");

  const isDesktop = Boolean(window.synqDesktop?.isDesktop);

  const loadRooms = useCallback(async () => {
    try {
      const data = await roomsApi.listMine();
      setOwnedRooms(data.ownedRooms || data.rooms || []);
      setSharedRooms(data.sharedRooms || []);
    } catch {
      showToast("Could not load rooms", "error");
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadRooms();
  }, [loadRooms]);

  async function handleCreateRoom(e) {
    e.preventDefault();
    setCreating(true);
    try {
      const data = await roomsApi.create({
        name: newRoomName.trim() || "Untitled project",
        language: newLanguage,
        default_role: newAccess,
      });
      setCreateOpen(false);
      setNewRoomName("");
      showToast(`Created "${data.room.name}"`, "success");
      navigate(`/room/${data.room.id}`);
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not create room", "error");
    } finally {
      setCreating(false);
    }
  }

  function handleJoin(e) {
    e.preventDefault();
    const raw = joinInput.trim();
    if (!raw) return;
    const match = raw.match(
      /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i
    );
    const roomId = match ? match[1] : raw;
    navigate(`/room/${roomId}`);
  }

  async function handleRenameSubmit(roomId) {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (!trimmed) return;
    const existing = ownedRooms.find((r) => r.id === roomId);
    if (!existing || existing.name === trimmed) return;

    try {
      const data = await roomsApi.update(roomId, { name: trimmed });
      setOwnedRooms((prev) =>
        prev.map((r) => (r.id === roomId ? { ...r, ...data.room } : r))
      );
      showToast("Room renamed", "success");
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not rename room", "error");
    }
  }

  async function handleDeleteRoom(room) {
    const confirmed = window.confirm(
      `Delete "${room.name}"? Anyone currently inside will be disconnected.`
    );
    if (!confirmed) return;
    try {
      await roomsApi.delete(room.id);
      setOwnedRooms((prev) => prev.filter((r) => r.id !== room.id));
      showToast(`Deleted "${room.name}"`, "info");
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not delete room", "error");
    }
  }

  return (
    <div className="min-h-screen bg-[#14161A] text-[#E6E8EC] flex flex-col">
      {/* Top Bar */}
      <header className="h-14 shrink-0 border-b border-[#2D323D] bg-[#1B1E24] px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="w-7 h-7 rounded-md bg-[#3B82F6] flex items-center justify-center">
            <Code2 className="w-4 h-4 text-white" />
          </div>
          <span className="font-semibold text-base tracking-tight">SynQ</span>
          {isDesktop && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/30 text-[11px] font-medium text-blue-300">
              <Laptop className="w-3 h-3" />
              Desktop host
            </span>
          )}
        </div>

        <form onSubmit={handleJoin} className="hidden md:flex items-center gap-2 max-w-sm flex-1">
          <input
            type="text"
            value={joinInput}
            onChange={(e) => setJoinInput(e.target.value)}
            placeholder="Paste room link or ID to open"
            className="flex-1 min-w-0 h-8 px-3 rounded-md bg-[#14161A] border border-[#2D323D] text-xs font-mono text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
          />
          <button
            type="submit"
            className="h-8 px-3 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC]"
          >
            Join
          </button>
        </form>

        <div className="flex items-center gap-3 shrink-0">
          <span className="inline-flex items-center gap-1.5 text-xs text-[#8F96A3]">
            <User className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{user?.username}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              logout();
              navigate("/login", { replace: true });
            }}
            className="h-8 px-2.5 rounded-md border border-[#2D323D] hover:bg-[#22262E] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign out</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8 space-y-8">
        {/* Heading + Actions */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Rooms dashboard</h1>
            <p className="text-sm text-[#8F96A3] mt-1">
              Create rooms, link local project folders from SynQ Desktop, and manage who can
              open them.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadRooms}
              title="Refresh room status"
              className="h-9 px-3 rounded-lg bg-[#1B1E24] hover:bg-[#22262E] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#8F96A3]" />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="h-9 px-4 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-sm font-medium text-white inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              New room
            </button>
          </div>
        </div>

        {/* My Rooms */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-[#E6E8EC]">My rooms</h2>

          {loading ? (
            <div className="rounded-xl bg-[#1B1E24] border border-[#2D323D] p-8 text-center text-sm text-[#8F96A3]">
              Loading your rooms...
            </div>
          ) : ownedRooms.length === 0 ? (
            <div className="rounded-xl bg-[#1B1E24] border border-dashed border-[#2D323D] p-10 text-center space-y-3">
              <Folder className="w-8 h-8 text-[#8F96A3] mx-auto" />
              <div className="text-sm font-medium text-[#E6E8EC]">No rooms yet</div>
              <p className="text-xs text-[#8F96A3] max-w-sm mx-auto">
                Create a room to start collaborating. Open it in SynQ Desktop to share a local
                project folder live.
              </p>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="mt-2 px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Create your first room
              </button>
            </div>
          ) : (
            <div className="rounded-xl bg-[#1B1E24] border border-[#2D323D] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#2D323D] text-xs font-medium text-[#8F96A3] bg-[#171A20]">
                      <th className="px-4 py-3">Room</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Access</th>
                      <th className="px-4 py-3">Updated</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2D323D] text-sm">
                    {ownedRooms.map((room) => (
                      <tr
                        key={room.id}
                        className="hover:bg-[#22262E]/70 transition-colors"
                      >
                        <td className="px-4 py-3 min-w-[200px]">
                          {renamingId === room.id ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleRenameSubmit(room.id);
                              }}
                            >
                              <input
                                type="text"
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onBlur={() => handleRenameSubmit(room.id)}
                                className="px-2 py-1 rounded bg-[#14161A] border border-[#3B82F6] text-sm text-[#E6E8EC] focus:outline-none w-full max-w-xs"
                              />
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => navigate(`/room/${room.id}`)}
                              className="flex items-center gap-2.5 text-left group"
                            >
                              <Folder className="w-4 h-4 text-[#3B82F6] shrink-0" />
                              <div className="min-w-0">
                                <div className="font-medium text-[#E6E8EC] group-hover:text-blue-300 truncate">
                                  {room.name}
                                </div>
                                {room.host_folder_name && (
                                  <div className="text-[11px] font-mono text-[#8F96A3] truncate">
                                    {room.host_folder_name}
                                  </div>
                                )}
                              </div>
                            </button>
                          )}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          {room.hostOnline ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-xs font-medium">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Host online
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#22262E] text-[#8F96A3] text-xs font-medium">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#6B7280]" />
                              Offline
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <AccessBadge defaultRole={room.default_role} />
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap text-xs text-[#8F96A3]">
                          {formatDate(room.updated_at)}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => navigate(`/room/${room.id}`)}
                              className="px-2.5 py-1.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Open
                            </button>
                            <button
                              type="button"
                              onClick={() => setShareRoom(room)}
                              title="Manage permissions"
                              aria-label="Manage permissions"
                              className="p-1.5 rounded-md text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#2A2F3A]"
                            >
                              <Shield className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingId(room.id);
                                setRenameDraft(room.name);
                              }}
                              title="Rename room"
                              aria-label="Rename room"
                              className="p-1.5 rounded-md text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#2A2F3A]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteRoom(room)}
                              title="Delete room"
                              aria-label="Delete room"
                              className="p-1.5 rounded-md text-[#8F96A3] hover:text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* Shared With Me */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-[#E6E8EC]">Shared with me</h2>
          {sharedRooms.length === 0 ? (
            <div className="rounded-xl bg-[#1B1E24] border border-[#2D323D] px-5 py-6 text-xs text-[#8F96A3]">
              Rooms other users share with your account will appear here.
            </div>
          ) : (
            <div className="rounded-xl bg-[#1B1E24] border border-[#2D323D] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#2D323D] text-xs font-medium text-[#8F96A3] bg-[#171A20]">
                      <th className="px-4 py-3">Room</th>
                      <th className="px-4 py-3">Owner</th>
                      <th className="px-4 py-3">Your access</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Open</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2D323D] text-sm">
                    {sharedRooms.map((room) => (
                      <tr key={room.id} className="hover:bg-[#22262E]/70 transition-colors">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <Folder className="w-4 h-4 text-emerald-400 shrink-0" />
                            <span className="font-medium text-[#E6E8EC]">{room.name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-[#8F96A3]">
                          {room.owner_username || "Owner"}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span className="px-2 py-0.5 rounded bg-[#22262E] text-[#E6E8EC] capitalize">
                            {room.member_role}
                          </span>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {room.hostOnline ? (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-xs font-medium">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              Host online
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#22262E] text-[#8F96A3] text-xs font-medium">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#6B7280]" />
                              Offline
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => navigate(`/room/${room.id}`)}
                            className="px-2.5 py-1.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Open
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </main>

      {/* Create Room Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 px-4">
          <div className="w-full max-w-md rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#E6E8EC]">New room</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-md text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateRoom} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                  Room name
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  maxLength={100}
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  placeholder="My project"
                  className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                  Default language
                </label>
                <select
                  value={newLanguage}
                  onChange={(e) => setNewLanguage(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC]"
                >
                  {LANGUAGES.map((lang) => (
                    <option key={lang.key} value={lang.key}>
                      {lang.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                  General access
                </label>
                <select
                  value={newAccess}
                  onChange={(e) => setNewAccess(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC]"
                >
                  <option value="none">Restricted (only invited people)</option>
                  <option value="viewer">Anyone with link can view</option>
                  <option value="editor">Anyone with link can edit</option>
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-[#2D323D] text-xs font-medium text-[#8F96A3] hover:text-[#E6E8EC]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-medium text-white"
                >
                  {creating ? "Creating..." : "Create room"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Permissions Modal */}
      <ShareModal
        isOpen={Boolean(shareRoom)}
        room={shareRoom}
        ownerName={user?.username}
        onClose={() => setShareRoom(null)}
        onRoomUpdated={(updated) => {
          setShareRoom((prev) => (prev ? { ...prev, ...updated } : prev));
          setOwnedRooms((prev) =>
            prev.map((r) => (r.id === updated.id ? { ...r, ...updated } : r))
          );
        }}
      />
    </div>
  );
}
