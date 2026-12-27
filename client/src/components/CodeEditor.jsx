import { useEffect, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { MonacoBinding } from "y-monaco";
import { FileCode2, Loader2 } from "lucide-react";

const SAFE_HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;

function sanitizeHexColor(value) {
  return typeof value === "string" && SAFE_HEX_COLOR_RE.test(value.trim())
    ? value.trim()
    : "#3B82F6";
}

function escapeCssContent(value) {
  return String(value || "User")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n\f]/g, " ")
    .slice(0, 40);
}

export default function CodeEditor({
  yText,
  provider,
  filePath,
  language,
  readOnly,
  loadingFile,
  fileError,
  onRunShortcut,
}) {
  const [editorInstance, setEditorInstance] = useState(null);
  const bindingRef = useRef(null);
  const runShortcutRef = useRef(onRunShortcut);
  runShortcutRef.current = onRunShortcut;

  // Dynamically style remote Yjs cursors and name flags per clientID
  useEffect(() => {
    if (!provider?.awareness) return;
    const styleEl = document.createElement("style");
    styleEl.setAttribute("data-synq-cursors", "true");
    document.head.appendChild(styleEl);

    function syncCursorStyles() {
      const rules = [];
      provider.awareness.getStates().forEach((state, clientId) => {
        if (!state?.user || !Number.isInteger(clientId)) return;
        const color = sanitizeHexColor(state.user.color);
        const name = escapeCssContent(state.user.name || "Guest");
        rules.push(`
          .yRemoteSelection-${clientId} {
            background-color: ${color};
            opacity: 0.25;
          }
          .yRemoteSelectionHead-${clientId} {
            position: absolute;
            border-left: 2px solid ${color};
            height: 100%;
            box-sizing: border-box;
          }
          .yRemoteSelectionHead-${clientId}::after {
            content: "${name}";
            position: absolute;
            top: -1.3rem;
            left: -2px;
            padding: 1px 6px;
            font-family: "Plus Jakarta Sans", sans-serif;
            font-size: 11px;
            font-weight: 600;
            line-height: 1.25;
            color: #ffffff;
            background: ${color};
            border-radius: 4px 4px 4px 0;
            white-space: nowrap;
            pointer-events: none;
            z-index: 40;
          }
        `);
      });
      styleEl.textContent = rules.join("\n");
    }

    syncCursorStyles();
    provider.awareness.on("change", syncCursorStyles);

    return () => {
      provider.awareness.off("change", syncCursorStyles);
      styleEl.remove();
    };
  }, [provider]);

  // Bind Monaco model to whichever Y.Text matches the active open file
  useEffect(() => {
    if (!editorInstance || !provider) return;

    bindingRef.current?.destroy();
    bindingRef.current = null;

    if (!yText) return;
    const model = editorInstance.getModel();
    if (!model) return;

    bindingRef.current = new MonacoBinding(
      yText,
      model,
      new Set([editorInstance]),
      provider.awareness
    );

    return () => {
      bindingRef.current?.destroy();
      bindingRef.current = null;
    };
  }, [editorInstance, yText, provider]);

  function handleBeforeMount(monaco) {
    monaco.editor.defineTheme("synq-dark", {
      base: "vs-dark",
      inherit: true,
      rules: [],
      colors: {
        "editor.background": "#14161A",
        "editorGutter.background": "#14161A",
        "editorLineNumber.foreground": "#525866",
        "editorLineNumber.activeForeground": "#A7AEBC",
        "editor.lineHighlightBackground": "#1B1E24",
        "editorCursor.foreground": "#3B82F6",
        "editor.selectionBackground": "#264F78",
      },
    });
  }

  function handleDidMount(editor, monaco) {
    setEditorInstance(editor);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      runShortcutRef.current?.();
    });
  }

  return (
    <div className="relative flex-1 min-h-0 w-full bg-[#14161A]">
      {!filePath ? (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 text-center px-6 bg-[#14161A]">
          <FileCode2 className="w-8 h-8 text-[#525866]" />
          <p className="text-sm text-[#8F96A3]">
            Select a file from the explorer to open it here.
          </p>
        </div>
      ) : fileError ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center px-6 text-center bg-[#14161A]">
          <p className="text-sm text-rose-300 max-w-md">{fileError}</p>
        </div>
      ) : loadingFile || !yText ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center gap-2 text-sm text-[#8F96A3] bg-[#14161A]">
          <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6]" />
          <span>Loading {filePath} from host...</span>
        </div>
      ) : null}

      {readOnly && filePath && yText && (
        <div className="absolute top-3 right-5 z-20 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-medium pointer-events-none">
          Read-only viewer
        </div>
      )}

      <Editor
        height="100%"
        width="100%"
        theme="synq-dark"
        path={filePath || "__empty__"}
        language={language || "plaintext"}
        beforeMount={handleBeforeMount}
        onMount={handleDidMount}
        options={{
          readOnly: readOnly || !yText,
          minimap: { enabled: false },
          fontSize: 14,
          fontFamily: "'JetBrains Mono', ui-monospace, monospace",
          fontLigatures: true,
          lineHeight: 22,
          padding: { top: 18, bottom: 18 },
          smoothScrolling: true,
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 2,
          wordWrap: "on",
          renderLineHighlight: "line",
        }}
      />
    </div>
  );
}
