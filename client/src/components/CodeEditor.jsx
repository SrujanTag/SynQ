import { useEffect, useRef } from "react";
import Editor from "@monaco-editor/react";
import { MonacoBinding } from "y-monaco";
import { LANGUAGES } from "../utils/starterCode";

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
  doc,
  provider,
  language,
  readOnly,
  onRunShortcut,
}) {
  const editorRef = useRef(null);
  const bindingRef = useRef(null);
  const runShortcutRef = useRef(onRunShortcut);
  runShortcutRef.current = onRunShortcut;

  const monacoLanguage =
    LANGUAGES.find((l) => l.key === language)?.monacoId || "cpp";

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

  // Bind Monaco model to Yjs shared text
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !doc || !provider) return;

    const model = editor.getModel();
    if (!model) return;

    bindingRef.current?.destroy();
    const yText = doc.getText("monaco");
    bindingRef.current = new MonacoBinding(
      yText,
      model,
      new Set([editor]),
      provider.awareness
    );

    return () => {
      bindingRef.current?.destroy();
      bindingRef.current = null;
    };
  }, [doc, provider]);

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
    editorRef.current = editor;

    // Bind immediately if doc & provider are already ready
    if (doc && provider && editor.getModel()) {
      bindingRef.current?.destroy();
      bindingRef.current = new MonacoBinding(
        doc.getText("monaco"),
        editor.getModel(),
        new Set([editor]),
        provider.awareness
      );
    }

    // Ctrl+Enter / Cmd+Enter triggers Run
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      runShortcutRef.current?.();
    });
  }

  return (
    <div className="relative flex-1 min-h-0 w-full bg-[#14161A]">
      {readOnly && (
        <div className="absolute top-3 right-5 z-20 px-2.5 py-1 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-medium pointer-events-none">
          Read-only viewer mode
        </div>
      )}
      <Editor
        height="100%"
        width="100%"
        theme="synq-dark"
        language={monacoLanguage}
        beforeMount={handleBeforeMount}
        onMount={handleDidMount}
        options={{
          readOnly,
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
