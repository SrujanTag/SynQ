import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Code2, Laptop, Users, FolderGit2 } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../components/Toast";

export default function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const rawNext = searchParams.get("next") || "/";
  const nextPath =
    rawNext.startsWith("/") && !rawNext.startsWith("//") && !rawNext.startsWith("/\\")
      ? rawNext
      : "/";

  const { user, loading, login, register } = useAuth();
  const { showToast } = useToast();

  const [mode, setMode] = useState("login");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const isDesktop = Boolean(window.synqDesktop?.isDesktop);

  useEffect(() => {
    if (!loading && user) {
      navigate(nextPath, { replace: true });
    }
  }, [user, loading, navigate, nextPath]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (mode === "login") {
        const loggedIn = await login(email.trim(), password);
        showToast(`Welcome back, ${loggedIn.username}`, "success");
      } else {
        const created = await register(username.trim(), email.trim(), password);
        showToast(`Account created for ${created.username}`, "success");
      }
      navigate(nextPath, { replace: true });
    } catch (err) {
      setError(err?.response?.data?.error || "Could not sign in. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#14161A] text-[#E6E8EC] flex flex-col">
      <header className="h-14 border-b border-[#2D323D] px-6 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-md bg-[#3B82F6] flex items-center justify-center">
            <Code2 className="w-4 h-4 text-white" />
          </div>
          <span className="font-semibold text-base tracking-tight">SynQ</span>
          {isDesktop && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/30 text-[11px] font-medium text-blue-300">
              <Laptop className="w-3 h-3" />
              Desktop
            </span>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
        <section className="lg:col-span-6 space-y-6">
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
            Share your project folder live, straight from your desk.
          </h1>
          <p className="text-base text-[#8F96A3] leading-relaxed">
            Host any local folder from the SynQ desktop app. Collaborators join from a
            browser or desktop window, browse the file tree on demand, edit with live
            cursors, and download a copy whenever they need it.
          </p>

          <ul className="space-y-3 text-sm text-[#C9CED8]">
            <li className="flex items-start gap-3">
              <FolderGit2 className="w-4 h-4 text-[#3B82F6] mt-0.5 shrink-0" />
              <span>Files stay on the host PC and go offline the moment the host disconnects.</span>
            </li>
            <li className="flex items-start gap-3">
              <Users className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <span>Manage rooms, invite teammates, and switch viewer or editor access live.</span>
            </li>
            <li className="flex items-start gap-3">
              <Laptop className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              <span>Host with the desktop app; join instantly from any browser.</span>
            </li>
          </ul>
        </section>

        <section className="lg:col-span-6 flex justify-center lg:justify-end">
          <div className="w-full max-w-md rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 shadow-2xl">
            <h2 className="text-lg font-semibold text-[#E6E8EC]">
              {mode === "login" ? "Sign in to SynQ" : "Create your SynQ account"}
            </h2>
            <p className="text-xs text-[#8F96A3] mt-1 mb-5">
              Sign in to access your rooms dashboard and manage sharing permissions.
            </p>

            <div className="grid grid-cols-2 gap-1 p-1 mb-5 rounded-lg bg-[#14161A] border border-[#2D323D]">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError("");
                }}
                className={`py-2 text-sm font-medium rounded-md transition-colors ${
                  mode === "login"
                    ? "bg-[#22262E] text-[#E6E8EC]"
                    : "text-[#8F96A3] hover:text-[#E6E8EC]"
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError("");
                }}
                className={`py-2 text-sm font-medium rounded-md transition-colors ${
                  mode === "register"
                    ? "bg-[#22262E] text-[#E6E8EC]"
                    : "text-[#8F96A3] hover:text-[#E6E8EC]"
                }`}
              >
                Create account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === "register" && (
                <div>
                  <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                    Username
                  </label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={50}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="srujan"
                    className="w-full px-3 py-2.5 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                  {mode === "login" ? "Email or username" : "Email"}
                </label>
                <input
                  type={mode === "register" ? "email" : "text"}
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={
                    mode === "login" ? "you@example.com or username" : "you@example.com"
                  }
                  className="w-full px-3 py-2.5 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#8F96A3] mb-1.5">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  className="w-full px-3 py-2.5 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
                />
              </div>

              {error && (
                <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-md px-3 py-2">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-sm font-medium text-white transition-colors"
              >
                {submitting
                  ? "Please wait..."
                  : mode === "login"
                  ? "Sign in"
                  : "Create account"}
              </button>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
