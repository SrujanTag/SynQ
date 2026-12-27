import { useState } from "react";
import { Terminal, ChevronDown, ChevronUp, Loader2 } from "lucide-react";

export default function OutputPanel({
  lastRun,
  stdin,
  onStdinChange,
  readOnly,
  open,
  onToggleOpen,
}) {
  const [activeTab, setActiveTab] = useState("output");

  const hasOutput = Boolean(lastRun?.stdout || lastRun?.stderr || lastRun?.isRunning);

  return (
    <div
      className={`shrink-0 bg-[#1B1E24] border-t border-[#2D323D] flex flex-col transition-[height] duration-150 ${
        open ? "h-56" : "h-9"
      }`}
    >
      {/* Header Bar */}
      <div className="h-9 shrink-0 px-3 flex items-center justify-between border-b border-[#2D323D]/80">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setActiveTab("output");
              if (!open) onToggleOpen();
            }}
            className={`inline-flex items-center gap-1.5 text-xs font-medium py-1 border-b-2 transition-colors ${
              activeTab === "output" && open
                ? "border-[#3B82F6] text-[#E6E8EC]"
                : "border-transparent text-[#8F96A3] hover:text-[#E6E8EC]"
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            Output
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("stdin");
              if (!open) onToggleOpen();
            }}
            className={`text-xs font-medium py-1 border-b-2 transition-colors ${
              activeTab === "stdin" && open
                ? "border-[#3B82F6] text-[#E6E8EC]"
                : "border-transparent text-[#8F96A3] hover:text-[#E6E8EC]"
            }`}
          >
            Input (stdin)
          </button>

          {lastRun && !lastRun.isRunning && typeof lastRun.exitCode === "number" && (
            <span
              className={`px-1.5 py-0.5 rounded font-mono text-[11px] ${
                lastRun.exitCode === 0
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "bg-rose-500/15 text-rose-300"
              }`}
            >
              exit {lastRun.exitCode}
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {lastRun?.ranBy && (
            <span className="text-[11px] text-[#8F96A3] hidden sm:inline">
              {lastRun.isRunning
                ? `Running (${lastRun.ranBy})...`
                : `Ran by ${lastRun.ranBy} · ${lastRun.language}`}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleOpen}
            className="p-1 rounded text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
            aria-label={open ? "Collapse output panel" : "Expand output panel"}
          >
            {open ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Body */}
      {open && (
        <div className="flex-1 min-h-0 overflow-y-auto p-3 bg-[#14161A]">
          {activeTab === "stdin" ? (
            <textarea
              value={stdin}
              disabled={readOnly}
              onChange={(e) => onStdinChange(e.target.value)}
              placeholder="Optional standard input passed to your program when you click Run..."
              className="w-full h-full resize-none bg-[#1B1E24] border border-[#2D323D] rounded-md p-2.5 text-xs font-mono text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6] disabled:opacity-60"
            />
          ) : lastRun?.isRunning ? (
            <div className="flex items-center gap-2 text-xs font-mono text-[#8F96A3]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" />
              Executing in OnlineCompiler sandbox...
            </div>
          ) : !hasOutput ? (
            <p className="text-xs font-mono text-[#8F96A3]">
              Click Run (or press Ctrl+Enter) to execute code. Output is synced live to everyone
              in the room.
            </p>
          ) : (
            <div className="space-y-2 font-mono text-xs leading-relaxed">
              {lastRun.stdout && (
                <pre className="whitespace-pre-wrap break-words text-[#E6E8EC] m-0">
                  {lastRun.stdout}
                </pre>
              )}
              {lastRun.stderr && (
                <pre className="whitespace-pre-wrap break-words text-rose-400 m-0">
                  {lastRun.stderr}
                </pre>
              )}
              {!lastRun.stdout && !lastRun.stderr && (
                <span className="text-[#8F96A3]">Program finished with no output.</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
