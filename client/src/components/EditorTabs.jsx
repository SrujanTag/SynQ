import { X, FileCode2 } from "lucide-react";
import { getFileName } from "../utils/fileTypes";

export default function EditorTabs({
  openTabs,
  activeFile,
  onSelectTab,
  onCloseTab,
}) {
  if (!openTabs || openTabs.length === 0) return null;

  return (
    <div className="h-9 shrink-0 bg-[#171A20] border-b border-[#2D323D] flex items-center overflow-x-auto">
      {openTabs.map((filePath) => {
        const isActive = filePath === activeFile;
        return (
          <div
            key={filePath}
            title={filePath}
            onClick={() => onSelectTab(filePath)}
            className={`group h-full px-3 flex items-center gap-2 border-r border-[#2D323D] cursor-pointer select-none shrink-0 text-xs font-mono transition-colors ${
              isActive
                ? "bg-[#14161A] text-[#E6E8EC] border-t-2 border-t-[#3B82F6]"
                : "bg-[#171A20] text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#1B1E24] border-t-2 border-t-transparent"
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5 shrink-0 opacity-80" />
            <span>{getFileName(filePath)}</span>
            <button
              type="button"
              aria-label={`Close ${getFileName(filePath)}`}
              onClick={(e) => {
                e.stopPropagation();
                onCloseTab(filePath);
              }}
              className="p-0.5 rounded hover:bg-[#2D323D] text-[#8F96A3] hover:text-[#E6E8EC]"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
