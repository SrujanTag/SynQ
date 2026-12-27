const EXTENSION_TO_MONACO = {
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  c: "c",
  h: "cpp",
  hpp: "cpp",
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  ts: "typescript",
  tsx: "typescript",
  java: "java",
  json: "json",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  md: "markdown",
  sql: "sql",
  yml: "yaml",
  yaml: "yaml",
  xml: "xml",
  sh: "shell",
  bash: "shell",
  txt: "plaintext",
};

const EXTENSION_TO_RUNNER = {
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  py: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  java: "java",
};

export function getFileExtension(filePath) {
  if (!filePath || typeof filePath !== "string") return "";
  const base = filePath.split("/").pop() || "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function getFileName(filePath) {
  if (!filePath) return "";
  const parts = filePath.split("/");
  return parts[parts.length - 1] || filePath;
}

export function getParentDir(filePath) {
  if (!filePath || !filePath.includes("/")) return "";
  return filePath.slice(0, filePath.lastIndexOf("/"));
}

export function getMonacoLanguageForPath(filePath, fallbackLang = "plaintext") {
  const ext = getFileExtension(filePath);
  return EXTENSION_TO_MONACO[ext] || fallbackLang;
}

export function getRunnableLanguageForPath(filePath) {
  const ext = getFileExtension(filePath);
  return EXTENSION_TO_RUNNER[ext] || null;
}

export function buildNestedTree(flatTree) {
  const root = { name: "", path: "", type: "dir", children: new Map() };

  for (const [relPath, meta] of Object.entries(flatTree || {})) {
    if (!relPath || !meta) continue;
    const parts = relPath.split("/").filter(Boolean);
    let current = root;
    let builtPath = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      builtPath = builtPath ? `${builtPath}/${part}` : part;
      const isLast = i === parts.length - 1;

      if (!current.children.has(part)) {
        current.children.set(part, {
          name: part,
          path: builtPath,
          type: isLast ? meta.type : "dir",
          size: isLast ? meta.size : undefined,
          children: new Map(),
        });
      } else if (isLast && meta.type === "file") {
        const node = current.children.get(part);
        node.type = "file";
        node.size = meta.size;
      }
      current = current.children.get(part);
    }
  }

  function toSortedArray(node) {
    const arr = Array.from(node.children.values()).map((child) => ({
      name: child.name,
      path: child.path,
      type: child.type,
      size: child.size,
      children: child.type === "dir" ? toSortedArray(child) : [],
    }));
    arr.sort((a, b) => {
      if (a.type !== b.type) return a.type === "dir" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return arr;
  }

  return toSortedArray(root);
}
