const LANGUAGE_MAP = {
  cpp: { language: "c++", file: "main.cpp" },
  python: { language: "python", file: "main.py" },
  javascript: { language: "javascript", file: "main.js" },
  java: { language: "java", file: "Main.java" },
};

const DEFAULT_API_URL = "https://api.onlinecompiler.io/api/v2/piston/execute";

export class ExecutorConfigError extends Error {
  constructor(message) {
    super(message);
    this.statusCode = 503;
  }
}

export async function executeRemoteCode({ language, code, stdin = "" }) {
  const apiKey = (process.env.ONLINECOMPILER_API_KEY || "").trim();
  if (!apiKey) {
    throw new ExecutorConfigError(
      "Code execution is not configured yet. Add your free ONLINECOMPILER_API_KEY to server/.env (get one at https://api.onlinecompiler.io/compilers/api-keys/)."
    );
  }

  const target = LANGUAGE_MAP[language];
  if (!target) {
    const err = new Error("Unsupported language");
    err.statusCode = 400;
    throw err;
  }

  const endpoint = process.env.ONLINECOMPILER_API_URL || DEFAULT_API_URL;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);

  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: apiKey,
      },
      body: JSON.stringify({
        language: target.language,
        version: "*",
        files: [{ name: target.file, content: code }],
        stdin: String(stdin || ""),
      }),
      signal: controller.signal,
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const upstreamMsg =
        data?.message || data?.error || `Execution service returned HTTP ${response.status}`;
      const err = new Error(upstreamMsg);
      err.statusCode =
        response.status === 401 || response.status === 403 ? 502 : response.status;
      throw err;
    }

    const compileErr = data?.compile?.stderr || "";
    const runStdout = data?.run?.stdout ?? data?.output ?? "";
    const runStderr = data?.run?.stderr ?? data?.error ?? "";
    const signal = data?.compile?.signal || data?.run?.signal || null;
    const signalNote = signal ? `Process terminated by signal ${signal}` : "";
    const combinedStderr = [compileErr, runStderr, signalNote].filter(Boolean).join("\n");
    const exitCode =
      typeof data?.compile?.code === "number" && data.compile.code !== 0
        ? data.compile.code
        : typeof data?.run?.code === "number"
        ? data.run.code
        : signal
        ? 137
        : combinedStderr
        ? 1
        : 0;

    return {
      stdout: String(runStdout),
      stderr: String(combinedStderr),
      exitCode,
      language,
    };
  } catch (err) {
    if (err.name === "AbortError") {
      const timeoutErr = new Error("Code execution timed out after 25s");
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}
