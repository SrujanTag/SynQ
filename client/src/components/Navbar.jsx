import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Code2,
  Play,
  Copy,
  Check,
  Wifi,
  WifiOff,
  Loader2,
  PanelLeft,
  LogIn,
  LogOut,
  Pencil,
} from "lucide-react";
import { LANGUAGES } from "../utils/starterCode";

export default function Navbar({
  roomName,
  isOwner,
  role,
  language,
  onLanguageChange,
  onRenameRoom,
  connectionStatus,
  isOnline,
  isRunning,
  onRun,
  onCopyLink,
  sidebarOpen,
  onToggleSidebar,
  user,
  onOpenAuth,
  onLogout,
}) {
  const [copied, setCopied] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(roomName);
  const submittingRenameRef = useRef(false);

  const isViewer = role === "viewer";

  function handleCopy() {
    onCopyLink();
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function submitRename(e) {
    if (e?.preventDefault) e.preventDefault();
    if (submittingRenameRef.current) return;
    submittingRenameRef.current = true;
    const trimmed = draftTitle.trim();
    setEditingTitle(false);
    try {
      if (trimmed && trimmed !== roomName) {
        await onRenameRoom(trimmed);
      }
    } finally {
      submittingRenameRef.current = false;
    }
  }

  let statusLabel = "Connecting";
  let statusTone = "text-amber-300 bg-amber-500/10 border-amber-500/25";
  let StatusIcon = Loader2;

  if (!isOnline) {
    statusLabel = "Offline · local cache";
    statusTone = "text-amber-300 bg-amber-500/10 border-amber-500/25";
    StatusIcon = WifiOff;
  } else if (connectionStatus === "connected") {
    statusLabel = "Synced";
    statusTone = "text-emerald-300 bg-emerald-500/10 border-emerald-500/25";
    StatusIcon = Wifi;
  }

  return (
    <header className="h-12 shrink-0 bg-[#1B1E24] border-b border-[#2D323D] px-3 flex items-center justify-between gap-3">
      {/* Left: Brand + Sidebar toggle + Room Name */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          className={`p-1.5 rounded-md border transition-colors ${
            sidebarOpen
              ? "bg-[#22262E] border-[#3B82F6]/40 text-[#E6E8EC]"
              : "border-transparent text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
          }`}
          title="Toggle sidebar"
          aria-label="Toggle sidebar"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <Link
          to="/"
          className="flex items-center gap-2 text-[#E6E8EC] hover:opacity-90 shrink-0"
        >
          <div className="w-6 h-6 rounded bg-[#3B82F6] flex items-center justify-center">
            <Code2 className="w-3.5 h-3.5 text-white" />
          </div>
          <span className="font-semibold text-sm hidden sm:inline">SynQ</span>
        </Link>

        <span className="text-[#2D323D] select-none">/</span>

        {editingTitle && isOwner ? (
          <form onSubmit={submitRename} className="min-w-0">
            <input
              type="text"
              autoFocus
              maxLength={100}
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onBlur={submitRename}
              className="px-2 py-0.5 rounded bg-[#14161A] border border-[#3B82F6] text-sm text-[#E6E8EC] focus:outline-none w-44 sm:w-56"
            />
          </form>
        ) : (
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-sm font-medium text-[#E6E8EC] truncate max-w-[160px] sm:max-w-[240px]">
              {roomName}
            </span>
            {isOwner && (
              <button
                type="button"
                onClick={() => {
                  setDraftTitle(roomName);
                  setEditingTitle(true);
                }}
                className="p-1 rounded text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
                title="Rename room"
                aria-label="Rename room"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Right: Language + Status + Copy Link + Run + Auth */}
      <div className="flex items-center gap-2 shrink-0">
        <select
          value={language}
          disabled={isViewer}
          onChange={(e) => onLanguageChange(e.target.value)}
          title={isViewer ? "Only editors can switch language" : "Select language"}
          className="h-8 px-2.5 rounded-md bg-[#14161A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6] disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {LANGUAGES.map((lang) => (
            <option key={lang.key} value={lang.key}>
              {lang.label}
            </option>
          ))}
        </select>

        <div
          className={`hidden md:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-xs font-medium ${statusTone}`}
        >
          <StatusIcon
            className={`w-3.5 h-3.5 ${
              StatusIcon === Loader2 ? "animate-spin" : ""
            }`}
          />
          <span>{statusLabel}</span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          className="h-8 px-2.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5 transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-[#8F96A3]" />
              <span className="hidden sm:inline">Copy link</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onRun}
          disabled={isViewer || isRunning}
          title={
            isViewer
              ? "Viewers cannot run code"
              : "Run code (Ctrl+Enter)"
          }
          className="h-8 px-3 rounded-md bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-semibold text-[#0B120D] inline-flex items-center gap-1.5 transition-colors"
        >
          {isRunning ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Running</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{isViewer ? "View-only" : "Run"}</span>
            </>
          )}
        </button>

        {user ? (
          <button
            type="button"
            onClick={onLogout}
            title={`Signed in as ${user.username} — click to sign out`}
            className="h-8 px-2.5 rounded-md border border-[#2D323D] hover:bg-[#22262E] text-xs text-[#8F96A3] hover:text-[#E6E8EC] inline-flex items-center gap-1.5"
          >
            <span className="hidden sm:inline">{user.username}</span>
            <LogOut className="w-3.5 h-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenAuth}
            title="Sign in"
            className="h-8 px-2.5 rounded-md border border-[#2D323D] hover:bg-[#22262E] text-xs text-[#8F96A3] hover:text-[#E6E8EC] inline-flex items-center gap-1.5"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Sign in</span>
          </button>
        )}
      </div>
    </header>
  );
}
