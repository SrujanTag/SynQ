import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  Code2,
  Play,
  Copy,
  Check,
  Loader2,
  PanelLeft,
  LogIn,
  LogOut,
  Pencil,
  FolderOpen,
  Download,
  Shield,
} from "lucide-react";

export default function Navbar({
  roomName,
  isOwner,
  isDesktop,
  role,
  hostOnline,
  folderName,
  onLinkFolder,
  onOpenPermissions,
  onDownloadZip,
  onRenameRoom,
  isRunning,
  canRun,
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

  return (
    <header className="h-12 shrink-0 bg-[#1B1E24] border-b border-[#2D323D] px-3 flex items-center justify-between gap-2">
      {/* Left: Sidebar toggle + Brand (Dashboard link) + Room title */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          className={`p-1.5 rounded-md border transition-colors ${
            sidebarOpen
              ? "bg-[#22262E] border-[#3B82F6]/40 text-[#E6E8EC]"
              : "border-transparent text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
          }`}
          title="Toggle explorer"
          aria-label="Toggle explorer"
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <Link
          to="/"
          title="Back to rooms dashboard"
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
              className="px-2 py-0.5 rounded bg-[#14161A] border border-[#3B82F6] text-sm text-[#E6E8EC] focus:outline-none w-40 sm:w-52"
            />
          </form>
        ) : (
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-sm font-medium text-[#E6E8EC] truncate max-w-[120px] sm:max-w-[210px]">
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

        {/* Host status indicator */}
        <span
          className={`hidden md:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0 ${
            hostOnline
              ? "bg-emerald-500/15 text-emerald-300"
              : "bg-[#22262E] text-[#8F96A3]"
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              hostOnline ? "bg-emerald-400" : "bg-[#6B7280]"
            }`}
          />
          {hostOnline ? (folderName ? `Live · ${folderName}` : "Host online") : "Host offline"}
        </span>
      </div>

      {/* Right: Host folder, Permissions, Download ZIP, Copy, Run, Auth */}
      <div className="flex items-center gap-1.5 shrink-0">
        {isOwner && isDesktop && (
          <button
            type="button"
            onClick={onLinkFolder}
            className="h-8 px-2.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6]" />
            <span className="hidden xl:inline">
              {hostOnline ? "Change folder" : "Link folder"}
            </span>
          </button>
        )}

        {isOwner && (
          <button
            type="button"
            onClick={onOpenPermissions}
            className="h-8 px-2.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5"
            title="Manage permissions"
          >
            <Shield className="w-3.5 h-3.5 text-[#8F96A3]" />
            <span className="hidden lg:inline">Permissions</span>
          </button>
        )}

        {hostOnline && (
          <button
            type="button"
            onClick={onDownloadZip}
            title="Download project copy (.zip)"
            className="h-8 px-2.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-[#8F96A3]" />
            <span className="hidden xl:inline">Download</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleCopy}
          className="h-8 px-2.5 rounded-md bg-[#22262E] hover:bg-[#2A2F3A] border border-[#2D323D] text-xs font-medium text-[#E6E8EC] inline-flex items-center gap-1.5"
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
          disabled={isViewer || isRunning || !canRun}
          title={
            isViewer
              ? "Viewers cannot run code"
              : !canRun
              ? "Open a C++, Java, Python, or JavaScript file to run"
              : "Run active file (Ctrl+Enter)"
          }
          className="h-8 px-3 rounded-md bg-[#22C55E] hover:bg-[#16A34A] disabled:opacity-45 disabled:cursor-not-allowed text-xs font-semibold text-[#0B120D] inline-flex items-center gap-1.5 transition-colors"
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
