import { useEffect, useRef, useState } from "react";
import { useAuth } from "../hooks/useAuth.jsx";

export function AuthModal({ open, onClose }) {
  const { login, signup } = useAuth();
  const [mode, setMode] = useState("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Reset form mode/error ONLY when opening the dialog (never on parent live-tick re-renders!)
  useEffect(() => {
    if (!open) return;
    setMode("login");
    setError(null);
  }, [open]);

  // Keyboard Escape dismissal using stable ref so live ball ticks never reset modal state
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") onCloseRef.current?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "signup") {
        await signup({ email, password, name });
      } else {
        await login({ email, password });
      }
      setName("");
      setPassword("");
      onClose();
    } catch (err) {
      setError(err.message || "Authentication failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-pavilion-border bg-pavilion-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 id="auth-modal-title" className="font-display text-2xl font-bold uppercase tracking-wide">
            {mode === "login" ? "Welcome back" : "Create fan account"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="rounded-lg p-1.5 text-pavilion-muted hover:bg-pavilion-elevated hover:text-pavilion-chalk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald"
          >
            ✕
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-pavilion-base p-1">
          <button
            type="button"
            onClick={() => {
              setMode("login");
              setError(null);
            }}
            className={`rounded-md py-1.5 text-xs font-semibold transition ${mode === "login"
              ? "bg-pavilion-elevated text-pavilion-chalk"
              : "text-pavilion-muted hover:text-pavilion-chalk"
              }`}
          >
            Log in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("signup");
              setError(null);
            }}
            className={`rounded-md py-1.5 text-xs font-semibold transition ${mode === "signup"
              ? "bg-pavilion-elevated text-pavilion-chalk"
              : "text-pavilion-muted hover:text-pavilion-chalk"
              }`}
          >
            Sign up
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === "signup" && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-pavilion-muted">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                className="mt-1 w-full rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-sm text-pavilion-chalk focus:border-pavilion-emerald focus:outline-none focus:ring-1 focus:ring-pavilion-emerald"
                placeholder="Enter your name"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-pavilion-muted">
              Email address
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              className="mt-1 w-full rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-sm text-pavilion-chalk focus:border-pavilion-emerald focus:outline-none focus:ring-1 focus:ring-pavilion-emerald"
              placeholder="you@example.com"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-pavilion-muted">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === "signup" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              className="mt-1 w-full rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-sm text-pavilion-chalk focus:border-pavilion-emerald focus:outline-none focus:ring-1 focus:ring-pavilion-emerald"
              placeholder={mode === "signup" ? "At least 8 characters" : "Enter password"}
            />
          </div>

          {error && (
            <p
              className="rounded-lg border border-pavilion-crimson/40 bg-pavilion-crimson/10 px-3 py-2 text-xs text-pavilion-crimson"
              role="alert"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-pavilion-emerald py-2.5 text-sm font-bold text-pavilion-base transition hover:bg-emerald-400 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-chalk"
          >
            {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Log in"}
          </button>
        </form>
      </div>
    </div>
  );
}
