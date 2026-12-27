import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "./Toast";

export default function AuthModal({ isOpen, onClose, initialMode = "login" }) {
  const [mode, setMode] = useState(initialMode);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const { login, register } = useAuth();
  const { showToast } = useToast();

  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setError("");
    }
  }, [isOpen, initialMode]);

  if (!isOpen) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      if (mode === "login") {
        const user = await login(email.trim(), password);
        showToast(`Signed in as ${user.username}`, "success");
      } else {
        const user = await register(username.trim(), email.trim(), password);
        showToast(`Account created for ${user.username}`, "success");
      }
      onClose();
    } catch (err) {
      setError(err?.response?.data?.error || "Could not complete request");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 px-4">
      <div className="w-full max-w-md rounded-xl bg-[#1B1E24] border border-[#2D323D] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h2 className="text-lg font-semibold text-[#E6E8EC]">
              {mode === "login" ? "Sign in to SynQ" : "Create a SynQ account"}
            </h2>
            <p className="text-xs text-[#8F96A3] mt-0.5">
              Sign in to own rooms, manage editor/viewer roles, and keep your workspace list.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#8F96A3] hover:text-[#E6E8EC] hover:bg-[#22262E]"
            aria-label="Close dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 mb-5 rounded-lg bg-[#14161A] border border-[#2D323D]">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError("");
            }}
            className={`py-1.5 text-sm font-medium rounded-md transition-colors ${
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
            className={`py-1.5 text-sm font-medium rounded-md transition-colors ${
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
                className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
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
              placeholder={mode === "login" ? "you@example.com or username" : "you@example.com"}
              className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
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
              className="w-full px-3 py-2 rounded-lg bg-[#14161A] border border-[#2D323D] text-sm text-[#E6E8EC] focus:outline-none focus:border-[#3B82F6]"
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
    </div>
  );
}
