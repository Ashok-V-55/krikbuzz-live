import { useEffect, useRef, useState } from "react";
import { useAuth } from "../hooks/useAuth.jsx";
import { apiRequest } from "../lib/api.js";
import { formatTime } from "../lib/format.js";

export function FanChat({
  matchId,
  messages,
  aiStatus = null,
  isOffline = false,
  onMessagePosted,
  onOpenAuth,
}) {
  const { isAuthenticated, token, user } = useAuth();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  const handleSend = async (e) => {
    e.preventDefault();
    if (isOffline) return;
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;

    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: "POST",
        token,
        body: { text: trimmed },
      });
      setText("");
      if (res.message && onMessagePosted) {
        onMessagePosted(res.message);
      }
    } catch (err) {
      if (err.status === 422) {
        setError({ kind: "moderation", text: `Blocked by AI moderation: ${err.message}` });
      } else if (err.status === 429) {
        const wait = err.details?.retryAfterSec || 5;
        setCooldownSec(wait);
        setError({ kind: "rate", text: `Slow down (5 msgs / 10s). Try again in ${wait}s.` });
      } else if (err.status === 503) {
        setError({ kind: "unavailable", text: err.message });
      } else {
        setError({ kind: "error", text: err.message });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-[360px] flex-col p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-display text-lg font-bold uppercase tracking-wide text-pavilion-chalk">
          Fan Chat
        </h2>
        <span className="text-[10px] text-pavilion-muted">
          {aiStatus?.configured === false ? "Moderation offline · 5 / 10s" : "AI moderated · 5 / 10s"}
        </span>
      </div>

      {isOffline && (
        <p
          className="mb-2 rounded-lg border border-pavilion-amber/40 bg-pavilion-amber/10 px-2.5 py-1.5 text-[11px] text-pavilion-amber"
          role="status"
        >
          Chat is paused while offline. Messages resume automatically when reconnected.
        </p>
      )}
      {!isOffline && aiStatus?.configured === false && (
        <p className="mb-2 rounded-lg border border-pavilion-amber/40 bg-pavilion-amber/10 px-2.5 py-1.5 text-[11px] text-pavilion-amber">
          Posting is paused because AI moderation is not configured (fail-closed safety).
        </p>
      )}

      <div
        className="flex-1 space-y-2 overflow-y-auto rounded-lg border border-pavilion-border bg-pavilion-base p-3"
        role="log"
        aria-live="polite"
        aria-label="Live fan chat messages"
      >
        {messages.length === 0 ? (
          <p className="py-10 text-center text-xs text-pavilion-muted">
            No messages yet. Kick off the match banter!
          </p>
        ) : (
          messages.map((m) => {
            const isMine = user && m.userId === user.id;
            return (
              <div
                key={m.id}
                className={`rounded-lg px-2.5 py-2 text-xs ${
                  isMine ? "bg-pavilion-emerald/10 border border-pavilion-emerald/25" : "bg-pavilion-surface"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-pavilion-chalk">
                    {m.userName}
                    {m.userRole === "admin" && (
                      <span className="ml-1.5 rounded bg-pavilion-amber/20 px-1 py-0.5 text-[9px] font-bold uppercase text-pavilion-amber">
                        Admin
                      </span>
                    )}
                  </span>
                  <span className="tabular-nums text-[10px] text-pavilion-muted">
                    {formatTime(m.createdAt)}
                  </span>
                </div>
                <p className="mt-0.5 break-words text-pavilion-chalk/90">{m.text}</p>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {error && (
        <p
          role="alert"
          className={`mt-2 rounded-lg border px-2.5 py-1.5 text-xs ${
            error.kind === "moderation"
              ? "border-pavilion-crimson/40 bg-pavilion-crimson/10 text-pavilion-crimson"
              : "border-pavilion-amber/40 bg-pavilion-amber/10 text-pavilion-amber"
          }`}
        >
          {error.text}
        </p>
      )}

      {isAuthenticated ? (
        <form onSubmit={handleSend} className="mt-2.5 flex gap-2">
          <div className="relative flex-1">
            <label htmlFor="chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="chat-input"
              type="text"
              maxLength={300}
              disabled={isOffline}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={isOffline ? "Offline — chat disabled" : "Say something about the match…"}
              className="w-full rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 pr-12 text-xs text-pavilion-chalk focus:border-pavilion-emerald focus:outline-none disabled:opacity-50"
            />
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 tabular-nums text-[10px] text-pavilion-muted">
              {text.length}/300
            </span>
          </div>
          <button
            type="submit"
            disabled={isOffline || busy || !text.trim() || cooldownSec > 0}
            className="shrink-0 rounded-lg bg-pavilion-emerald px-3.5 py-2 text-xs font-bold text-pavilion-base transition hover:bg-emerald-400 disabled:opacity-50"
          >
            {cooldownSec > 0 ? `${cooldownSec}s` : busy ? "…" : "Send"}
          </button>
        </form>
      ) : (
        <button
          type="button"
          disabled={isOffline}
          onClick={onOpenAuth}
          className="mt-2.5 w-full rounded-lg border border-pavilion-emerald/50 bg-pavilion-emerald/10 py-2 text-xs font-bold text-pavilion-emerald hover:bg-pavilion-emerald/20 disabled:opacity-50"
        >
          {isOffline ? "Offline — join chat when connected" : "Sign in to join fan chat"}
        </button>
      )}
    </div>
  );
}
