import { useState } from "react";
import {
  Users,
  History,
  Shield,
  Save,
  RotateCcw,
  Lock,
  Globe,
  UserPlus,
} from "lucide-react";

function formatTimestamp(iso) {
  try {
    return new Date(iso).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

export default function Sidebar({
  activeUsers,
  role,
  isOwner,
  defaultRole,
  members,
  onToggleDefaultRole,
  onAssignMember,
  snapshots,
  onSaveSnapshot,
  onRestoreSnapshot,
  savingSnapshot,
  restoringId,
}) {
  const [snapshotLabel, setSnapshotLabel] = useState("");
  const [memberIdentifier, setMemberIdentifier] = useState("");
  const [memberRole, setMemberRole] = useState("editor");
  const [assigning, setAssigning] = useState(false);

  const isEditor = role === "editor";

  async function handleSaveSnapshot(e) {
    e.preventDefault();
    await onSaveSnapshot(snapshotLabel.trim());
    setSnapshotLabel("");
  }

  async function handleAssignMember(e) {
    e.preventDefault();
    if (!memberIdentifier.trim()) return;
    setAssigning(true);
    try {
      await onAssignMember(memberIdentifier.trim(), memberRole);
      setMemberIdentifier("");
    } finally {
      setAssigning(false);
    }
  }

  return (
    <aside className="w-64 shrink-0 bg-[#1B1E24] border-r border-[#2D323D] flex flex-col min-h-0 overflow-y-auto">
      {/* Active Collaborators */}
      <section className="p-3.5 border-b border-[#2D323D]">
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="text-xs font-semibold text-[#E6E8EC] flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#8F96A3]" />
            People ({activeUsers.length})
          </h2>
          <span
            className={`text-[11px] px-1.5 py-0.5 rounded font-medium ${
              isOwner
                ? "bg-blue-500/15 text-blue-300"
                : isEditor
                ? "bg-emerald-500/15 text-emerald-300"
                : "bg-amber-500/15 text-amber-300"
            }`}
          >
            {isOwner ? "Owner" : isEditor ? "Editor" : "Viewer"}
          </span>
        </div>

        <ul className="space-y-1.5">
          {activeUsers.map((person) => (
            <li
              key={person.clientId}
              className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-md bg-[#14161A]/70"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center text-[11px] font-semibold text-white"
                  style={{ backgroundColor: person.color || "#3B82F6" }}
                >
                  {(person.name || "G").slice(0, 1).toUpperCase()}
                </span>
                <span className="text-xs text-[#E6E8EC] truncate">
                  {person.name}
                  {person.isSelf ? " (you)" : ""}
                </span>
              </div>
              <span className="text-[10px] text-[#8F96A3] shrink-0">
                {person.role || "editor"}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Owner Access Controls */}
      {isOwner && (
        <section className="p-3.5 border-b border-[#2D323D] space-y-3">
          <h2 className="text-xs font-semibold text-[#E6E8EC] flex items-center gap-1.5">
            <Shield className="w-3.5 h-3.5 text-[#3B82F6]" />
            Room access
          </h2>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onToggleDefaultRole("editor")}
              className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                defaultRole === "editor"
                  ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#E6E8EC]"
                  : "border-[#2D323D] bg-[#14161A] text-[#8F96A3] hover:text-[#E6E8EC]"
              }`}
            >
              <Globe className="w-3 h-3" />
              Editors
            </button>
            <button
              type="button"
              onClick={() => onToggleDefaultRole("viewer")}
              className={`flex items-center justify-center gap-1 py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                defaultRole === "viewer"
                  ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#E6E8EC]"
                  : "border-[#2D323D] bg-[#14161A] text-[#8F96A3] hover:text-[#E6E8EC]"
              }`}
            >
              <Lock className="w-3 h-3" />
              Read-only
            </button>
          </div>

          <form onSubmit={handleAssignMember} className="space-y-1.5">
            <div className="flex gap-1.5">
              <input
                type="text"
                value={memberIdentifier}
                onChange={(e) => setMemberIdentifier(e.target.value)}
                placeholder="Username or email"
                className="flex-1 min-w-0 px-2 py-1.5 rounded-md bg-[#14161A] border border-[#2D323D] text-xs text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
              />
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                className="px-1.5 py-1.5 rounded-md bg-[#14161A] border border-[#2D323D] text-xs text-[#E6E8EC]"
              >
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={assigning || !memberIdentifier.trim()}
              className="w-full py-1.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] disabled:opacity-50 border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center justify-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {assigning ? "Updating..." : "Set user role"}
            </button>
          </form>

          {members.length > 0 && (
            <ul className="space-y-1 pt-1">
              {members.map((m) => (
                <li
                  key={m.user_id}
                  className="flex items-center justify-between text-[11px] text-[#8F96A3] px-1"
                >
                  <span className="truncate">{m.username}</span>
                  <span className="font-mono text-[#E6E8EC]">{m.role}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* Version History Snapshots */}
      <section className="p-3.5 flex-1 flex flex-col min-h-0">
        <h2 className="text-xs font-semibold text-[#E6E8EC] flex items-center gap-1.5 mb-2.5">
          <History className="w-3.5 h-3.5 text-[#8F96A3]" />
          Version snapshots
        </h2>

        {isEditor && (
          <form onSubmit={handleSaveSnapshot} className="space-y-1.5 mb-3">
            <input
              type="text"
              value={snapshotLabel}
              onChange={(e) => setSnapshotLabel(e.target.value)}
              placeholder="Snapshot label (optional)"
              maxLength={100}
              className="w-full px-2.5 py-1.5 rounded-md bg-[#14161A] border border-[#2D323D] text-xs text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
            />
            <button
              type="submit"
              disabled={savingSnapshot}
              className="w-full py-1.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] disabled:opacity-50 border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center justify-center gap-1.5"
            >
              <Save className="w-3.5 h-3.5 text-[#3B82F6]" />
              {savingSnapshot ? "Saving..." : "Save snapshot"}
            </button>
          </form>
        )}

        {snapshots.length === 0 ? (
          <p className="text-xs text-[#8F96A3] leading-relaxed">
            No snapshots saved yet. Save checkpoints before large refactors so you can restore
            them live.
          </p>
        ) : (
          <ul className="space-y-2">
            {snapshots.map((snap) => (
              <li
                key={snap.id}
                className="p-2.5 rounded-lg bg-[#14161A] border border-[#2D323D] space-y-1.5"
              >
                <div className="text-xs font-medium text-[#E6E8EC] break-words">
                  {snap.label}
                </div>
                <div className="text-[11px] text-[#8F96A3]">
                  {snap.created_by || "Guest"} · {formatTimestamp(snap.created_at)}
                </div>
                {isEditor && (
                  <button
                    type="button"
                    disabled={restoringId === snap.id}
                    onClick={() => onRestoreSnapshot(snap.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#3B82F6] hover:text-blue-300 disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" />
                    {restoringId === snap.id ? "Restoring..." : "Restore version"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </aside>
  );
}
