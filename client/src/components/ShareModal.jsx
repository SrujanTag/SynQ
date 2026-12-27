import { useEffect, useState } from "react";
import { X, Lock, Eye, Edit3, UserPlus, Trash2, Copy, Check } from "lucide-react";
import { roomsApi } from "../services/api";
import { useToast } from "./Toast";

const ACCESS_OPTIONS = [
  {
    value: "none",
    label: "Restricted",
    desc: "Only invited people can open this room",
    Icon: Lock,
  },
  {
    value: "viewer",
    label: "Anyone with link can view",
    desc: "Visitors can browse files and watch edits live",
    Icon: Eye,
  },
  {
    value: "editor",
    label: "Anyone with link can edit",
    desc: "Visitors can edit files and run code",
    Icon: Edit3,
  },
];

export default function ShareModal({ isOpen, onClose, room, onRoomUpdated, ownerName }) {
  const { showToast } = useToast();
  const [defaultRole, setDefaultRole] = useState(room?.default_role || "none");
  const [members, setMembers] = useState([]);
  const [identifier, setIdentifier] = useState("");
  const [inviteRole, setInviteRole] = useState("editor");
  const [loading, setLoading] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isOpen || !room?.id) return;
    setDefaultRole(room.default_role || "none");
    setLoading(true);
    roomsApi
      .get(room.id)
      .then((data) => {
        setDefaultRole(data.room.default_role);
        setMembers(data.members || []);
      })
      .catch(() => {
        showToast("Could not load room permissions", "error");
      })
      .finally(() => setLoading(false));
  }, [isOpen, room?.id, room?.default_role, showToast]);

  if (!isOpen || !room) return null;

  async function handleAccessChange(nextRole) {
    setDefaultRole(nextRole);
    try {
      const data = await roomsApi.update(room.id, { default_role: nextRole });
      onRoomUpdated?.(data.room);
      showToast("Room access updated", "success");
    } catch (err) {
      setDefaultRole(room.default_role);
      showToast(err?.response?.data?.error || "Could not update access", "error");
    }
  }

  async function handleInvite(e) {
    e.preventDefault();
    if (!identifier.trim()) return;
    setInviting(true);
    try {
      const data = await roomsApi.setMemberRole(room.id, {
        identifier: identifier.trim(),
        role: inviteRole,
      });
      setMembers(data.members || []);
      setIdentifier("");
      showToast(`Granted ${data.member.username} ${inviteRole} access`, "success");
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not add user", "error");
    } finally {
      setInviting(false);
    }
  }

  async function handleMemberRoleChange(username, nextRole) {
    try {
      const data = await roomsApi.setMemberRole(room.id, {
        identifier: username,
        role: nextRole,
      });
      setMembers(data.members || []);
      showToast(`Updated ${username} to ${nextRole}`, "success");
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not update role", "error");
    }
  }

  async function handleRemoveMember(member) {
    try {
      const data = await roomsApi.removeMember(room.id, member.user_id);
      setMembers(data.members || []);
      showToast(`Removed ${member.username}`, "info");
    } catch (err) {
      showToast(err?.response?.data?.error || "Could not remove user", "error");
    }
  }

  async function handleCopyLink() {
    const link = `${window.location.origin}/room/${room.id}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      showToast("Room link copied", "success");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast("Copy failed — copy the URL from the room", "error");
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 px-4">
      <div className="w-full max-w-lg rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 shadow-2xl space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold text-[#E6E8EC] truncate">
              Permissions — {room.name}
            </h2>
            <p className="text-xs text-[#8F96A3] mt-0.5">
              Control who can open and edit this room. Changes apply immediately.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
            aria-label="Close permissions dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Add People */}
        <form onSubmit={handleInvite} className="flex gap-2">
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="Add by username or email"
            className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
          />
          <select
            value={inviteRole}
            onChange={(e) => setInviteRole(e.target.value)}
            className="px-2.5 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC]"
          >
            <option value="editor">Editor</option>
            <option value="viewer">Viewer</option>
          </select>
          <button
            type="submit"
            disabled={inviting || !identifier.trim()}
            className="px-3 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-xs font-medium text-white inline-flex items-center gap-1.5 shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Add
          </button>
        </form>

        {/* People with access */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-[#E6E8EC]">People with access</h3>
          <div className="rounded-lg border border-[#2D323D] bg-[#14161A] divide-y divide-[#2D323D] max-h-48 overflow-y-auto">
            <div className="px-3 py-2.5 flex items-center justify-between text-xs">
              <div>
                <div className="font-medium text-[#E6E8EC]">{ownerName || "You"}</div>
                <div className="text-[#8F96A3]">Room owner</div>
              </div>
              <span className="text-[#8F96A3] font-medium">Owner</span>
            </div>

            {loading ? (
              <div className="px-3 py-3 text-xs text-[#8F96A3]">Loading members...</div>
            ) : members.length === 0 ? (
              <div className="px-3 py-3 text-xs text-[#8F96A3]">
                No one invited individually yet.
              </div>
            ) : (
              members.map((m) => (
                <div
                  key={m.user_id}
                  className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-[#E6E8EC] truncate">{m.username}</div>
                    <div className="text-[#8F96A3] truncate">{m.email}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={m.role}
                      onChange={(e) => handleMemberRoleChange(m.username, e.target.value)}
                      className="px-2 py-1 rounded bg-[#1B1E24] border border-[#2D323D] text-xs text-[#E6E8EC]"
                    >
                      <option value="editor">Editor</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(m)}
                      title={`Remove ${m.username}`}
                      aria-label={`Remove ${m.username}`}
                      className="p-1.5 rounded text-[#8F96A3] hover:text-rose-400 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* General Access */}
        <div className="space-y-2">
          <h3 className="text-xs font-semibold text-[#E6E8EC]">General access</h3>
          <div className="grid grid-cols-1 gap-1.5">
            {ACCESS_OPTIONS.map((opt) => {
              const Icon = opt.Icon;
              const selected = defaultRole === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleAccessChange(opt.value)}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition-colors ${
                    selected
                      ? "border-[#3B82F6] bg-[#3B82F6]/10"
                      : "border-[#2D323D] bg-[#14161A] hover:bg-[#1E222A]"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      selected ? "text-[#3B82F6]" : "text-[#8F96A3]"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-[#E6E8EC]">{opt.label}</div>
                    <div className="text-[11px] text-[#8F96A3]">{opt.desc}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-[#2D323D]">
          <button
            type="button"
            onClick={handleCopyLink}
            className="px-3.5 py-2 rounded-lg bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-400" />
                Copied link
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 text-[#8F96A3]" />
                Copy room link
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-medium text-white"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
