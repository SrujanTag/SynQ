import { useMemo, useState } from "react";
import {
  ChevronRight,
  ChevronDown,
  Folder,
  FolderOpen,
  FileCode2,
  FilePlus,
  FolderPlus,
  Pencil,
  Trash2,
  Download,
  Users,
} from "lucide-react";
import { buildNestedTree, getParentDir } from "../utils/fileTypes";

function TreeNode({
  node,
  depth,
  activeFile,
  expandedDirs,
  onToggleDir,
  onSelectFile,
  canEdit,
  onStartCreate,
  onStartRename,
  onDelete,
  collaboratorsByFile,
  renamingPath,
  renameDraft,
  setRenameDraft,
  onSubmitRename,
  onCancelRename,
}) {
  const isExpanded = expandedDirs.has(node.path);
  const isActive = node.type === "file" && activeFile === node.path;
  const isRenaming = renamingPath === node.path;
  const viewersHere = collaboratorsByFile.get(node.path) || [];

  return (
    <div>
      <div
        className={`group flex items-center gap-1.5 pr-2 py-1 text-xs cursor-pointer select-none transition-colors ${
          isActive
            ? "bg-[#3B82F6]/20 text-[#E6E8EC]"
            : "text-[#C9CED8] hover:bg-[#22262E]"
        }`}
        style={{ paddingLeft: `${8 + depth * 12}px` }}
        onClick={() => {
          if (isRenaming) return;
          if (node.type === "dir") onToggleDir(node.path);
          else onSelectFile(node.path);
        }}
      >
        {node.type === "dir" ? (
          <>
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#8F96A3] shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-[#8F96A3] shrink-0" />
            )}
            {isExpanded ? (
              <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
            ) : (
              <Folder className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
            )}
          </>
        ) : (
          <>
            <span className="w-3.5 shrink-0" />
            <FileCode2 className="w-3.5 h-3.5 text-[#8F96A3] shrink-0" />
          </>
        )}

        {isRenaming ? (
          <form
            className="flex-1 min-w-0"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              onSubmitRename(node.path);
            }}
          >
            <input
              type="text"
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={onCancelRename}
              onKeyDown={(e) => {
                if (e.key === "Escape") onCancelRename();
              }}
              className="w-full px-1.5 py-0.5 rounded bg-[#14161A] border border-[#3B82F6] text-xs font-mono text-[#E6E8EC] focus:outline-none"
            />
          </form>
        ) : (
          <span className="flex-1 truncate font-mono text-[12px]">{node.name}</span>
        )}

        {/* Active collaborator dots on this file */}
        {!isRenaming && viewersHere.length > 0 && (
          <span className="flex items-center -space-x-1 shrink-0">
            {viewersHere.slice(0, 3).map((person) => (
              <span
                key={person.clientId}
                title={person.name}
                className="w-2 h-2 rounded-full ring-1 ring-[#1B1E24]"
                style={{ backgroundColor: person.color || "#3B82F6" }}
              />
            ))}
          </span>
        )}

        {/* Hover CRUD actions for editors */}
        {!isRenaming && canEdit && (
          <span
            className="hidden group-hover:flex items-center gap-0.5 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {node.type === "dir" && (
              <>
                <button
                  type="button"
                  title="New file here"
                  onClick={() => onStartCreate("file", node.path)}
                  className="p-0.5 rounded hover:bg-[#2D323D] text-[#8F96A3] hover:text-[#E6E8EC]"
                >
                  <FilePlus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="New folder here"
                  onClick={() => onStartCreate("dir", node.path)}
                  className="p-0.5 rounded hover:bg-[#2D323D] text-[#8F96A3] hover:text-[#E6E8EC]"
                >
                  <FolderPlus className="w-3 h-3" />
                </button>
              </>
            )}
            <button
              type="button"
              title="Rename"
              onClick={() => onStartRename(node.path)}
              className="p-0.5 rounded hover:bg-[#2D323D] text-[#8F96A3] hover:text-[#E6E8EC]"
            >
              <Pencil className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="Delete"
              onClick={() => onDelete(node)}
              className="p-0.5 rounded hover:bg-rose-500/20 text-[#8F96A3] hover:text-rose-400"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </span>
        )}
      </div>

      {node.type === "dir" && isExpanded && (
        <div>
          {node.children.map((child) => (
            <TreeNode
              key={child.path}
              node={child}
              depth={depth + 1}
              activeFile={activeFile}
              expandedDirs={expandedDirs}
              onToggleDir={onToggleDir}
              onSelectFile={onSelectFile}
              canEdit={canEdit}
              onStartCreate={onStartCreate}
              onStartRename={onStartRename}
              onDelete={onDelete}
              collaboratorsByFile={collaboratorsByFile}
              renamingPath={renamingPath}
              renameDraft={renameDraft}
              setRenameDraft={setRenameDraft}
              onSubmitRename={onSubmitRename}
              onCancelRename={onCancelRename}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function FileExplorer({
  folderName,
  flatTree,
  activeFile,
  onSelectFile,
  canEdit,
  hostOnline,
  onCreateEntry,
  onRenameEntry,
  onDeleteEntry,
  onDownloadZip,
  activeUsers,
  role,
  isOwner,
}) {
  const [expandedDirs, setExpandedDirs] = useState(() => new Set());
  const [creating, setCreating] = useState(null); // { type, parentDir }
  const [createDraft, setCreateDraft] = useState("");
  const [renamingPath, setRenamingPath] = useState(null);
  const [renameDraft, setRenameDraft] = useState("");

  const nodes = useMemo(() => buildNestedTree(flatTree), [flatTree]);

  const collaboratorsByFile = useMemo(() => {
    const map = new Map();
    for (const person of activeUsers || []) {
      if (!person.activeFile || person.isSelf) continue;
      if (!map.has(person.activeFile)) map.set(person.activeFile, []);
      map.get(person.activeFile).push(person);
    }
    return map;
  }, [activeUsers]);

  function toggleDir(dirPath) {
    setExpandedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  }

  function startCreate(type, parentDir = "") {
    if (parentDir) {
      setExpandedDirs((prev) => new Set(prev).add(parentDir));
    }
    setCreating({ type, parentDir });
    setCreateDraft("");
  }

  function submitCreate(e) {
    e.preventDefault();
    const raw = createDraft.trim().replace(/^\/+|\/+$/g, "");
    if (!raw || !creating) {
      setCreating(null);
      return;
    }
    const fullPath = creating.parentDir ? `${creating.parentDir}/${raw}` : raw;
    onCreateEntry(fullPath, creating.type);
    setCreating(null);
    setCreateDraft("");
  }

  function startRename(oldPath) {
    const name = oldPath.split("/").pop() || oldPath;
    setRenamingPath(oldPath);
    setRenameDraft(name);
  }

  function submitRename(oldPath) {
    const trimmed = renameDraft.trim().replace(/[/\\]/g, "");
    setRenamingPath(null);
    if (!trimmed) return;
    const oldName = oldPath.split("/").pop();
    if (trimmed === oldName) return;
    const parent = getParentDir(oldPath);
    const newPath = parent ? `${parent}/${trimmed}` : trimmed;
    onRenameEntry(oldPath, newPath);
  }

  function handleDelete(node) {
    const ok = window.confirm(
      `Delete ${node.type === "dir" ? "folder" : "file"} "${node.path}" on the host PC?`
    );
    if (ok) onDeleteEntry(node.path);
  }

  return (
    <aside className="w-64 shrink-0 bg-[#1B1E24] border-r border-[#2D323D] flex flex-col min-h-0">
      {/* Explorer Header */}
      <div className="h-9 px-3 border-b border-[#2D323D] flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-semibold text-[#E6E8EC] truncate">
          {folderName || "Explorer"}
        </span>
        {hostOnline && (
          <div className="flex items-center gap-0.5 shrink-0">
            {canEdit && (
              <>
                <button
                  type="button"
                  title="New file"
                  aria-label="New file"
                  onClick={() => startCreate("file", "")}
                  className="p-1 rounded text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
                >
                  <FilePlus className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  title="New folder"
                  aria-label="New folder"
                  onClick={() => startCreate("dir", "")}
                  className="p-1 rounded text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              title="Download project (.zip)"
              aria-label="Download project"
              onClick={onDownloadZip}
              className="p-1 rounded text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Inline Create Input */}
      {creating && (
        <form onSubmit={submitCreate} className="px-2.5 py-2 border-b border-[#2D323D] bg-[#14161A]">
          <div className="text-[11px] text-[#8F96A3] mb-1 truncate">
            New {creating.type === "dir" ? "folder" : "file"}
            {creating.parentDir ? ` in ${creating.parentDir}/` : ""}
          </div>
          <input
            type="text"
            autoFocus
            value={createDraft}
            onChange={(e) => setCreateDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setCreating(null);
            }}
            onBlur={() => setCreating(null)}
            placeholder={creating.type === "dir" ? "components" : "main.py"}
            className="w-full px-2 py-1 rounded bg-[#1B1E24] border border-[#3B82F6] text-xs font-mono text-[#E6E8EC] focus:outline-none"
          />
        </form>
      )}

      {/* File Tree */}
      <div className="flex-1 min-h-0 overflow-y-auto py-1.5">
        {!hostOnline ? (
          <p className="px-3 py-4 text-xs text-[#8F96A3] leading-relaxed">
            Waiting for the host to link a project folder from SynQ Desktop.
          </p>
        ) : nodes.length === 0 ? (
          <p className="px-3 py-4 text-xs text-[#8F96A3] leading-relaxed">
            This folder is empty. Create a file to get started.
          </p>
        ) : (
          nodes.map((node) => (
            <TreeNode
              key={node.path}
              node={node}
              depth={0}
              activeFile={activeFile}
              expandedDirs={expandedDirs}
              onToggleDir={toggleDir}
              onSelectFile={onSelectFile}
              canEdit={canEdit}
              onStartCreate={startCreate}
              onStartRename={startRename}
              onDelete={handleDelete}
              collaboratorsByFile={collaboratorsByFile}
              renamingPath={renamingPath}
              renameDraft={renameDraft}
              setRenameDraft={setRenameDraft}
              onSubmitRename={submitRename}
              onCancelRename={() => setRenamingPath(null)}
            />
          ))
        )}
      </div>

      {/* Online Collaborators */}
      <div className="shrink-0 border-t border-[#2D323D] p-3 max-h-44 overflow-y-auto">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-xs font-semibold text-[#E6E8EC] flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-[#8F96A3]" />
            People ({activeUsers.length})
          </h2>
          <span
            className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
              isOwner
                ? "bg-blue-500/15 text-blue-300"
                : role === "editor"
                ? "bg-emerald-500/15 text-emerald-300"
                : "bg-amber-500/15 text-amber-300"
            }`}
          >
            {isOwner ? "Owner" : role === "editor" ? "Editor" : "Viewer"}
          </span>
        </div>

        <ul className="space-y-1.5">
          {activeUsers.map((person) => (
            <li
              key={person.clientId}
              className="flex items-center justify-between gap-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center text-[10px] font-semibold text-white"
                  style={{ backgroundColor: person.color || "#3B82F6" }}
                >
                  {(person.name || "G").slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0">
                  <div className="text-[#E6E8EC] truncate leading-tight">
                    {person.name}
                    {person.isSelf ? " (you)" : ""}
                  </div>
                  {person.activeFile && (
                    <div className="text-[10px] font-mono text-[#8F96A3] truncate leading-tight">
                      {person.activeFile.split("/").pop()}
                    </div>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </aside>
  );
}
