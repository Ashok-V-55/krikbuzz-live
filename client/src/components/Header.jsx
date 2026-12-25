export function Header({
  connectionState,
  reconnectAttempt,
  lastSeq = 0,
  aiStatus = null,
  canInstall = false,
  onInstall = null,
  push = null,
  user,
  onOpenAuth,
  onLogout,
}) {
  const statusConfig = {
    live: {
      label: "Live",
      dot: "bg-pavilion-emerald",
      cls: "border-pavilion-emerald/40 bg-pavilion-emerald/10 text-pavilion-emerald",
    },
    syncing: {
      label: "Syncing…",
      dot: "bg-pavilion-amber animate-pulse",
      cls: "border-pavilion-amber/40 bg-pavilion-amber/10 text-pavilion-amber",
    },
    connecting: {
      label: "Connecting…",
      dot: "bg-pavilion-amber animate-pulse",
      cls: "border-pavilion-amber/40 bg-pavilion-amber/10 text-pavilion-amber",
    },
    reconnecting: {
      label: `Reconnecting${reconnectAttempt > 0 ? ` (${reconnectAttempt})` : "…"}`,
      dot: "bg-pavilion-amber animate-pulse",
      cls: "border-pavilion-amber/40 bg-pavilion-amber/10 text-pavilion-amber",
    },
    offline: {
      label: "Offline · Cached",
      dot: "bg-pavilion-crimson",
      cls: "border-pavilion-crimson/40 bg-pavilion-crimson/10 text-pavilion-crimson",
    },
    error: {
      label: "Stream Error",
      dot: "bg-pavilion-crimson",
      cls: "border-pavilion-crimson/40 bg-pavilion-crimson/10 text-pavilion-crimson",
    },
  };

  const st = statusConfig[connectionState] || statusConfig.connecting;

  return (
    <header className="sticky top-0 z-30 border-b border-pavilion-border bg-pavilion-surface/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          {/* Original Krikbuzz Live emblem */}
          <svg
            viewBox="0 0 32 32"
            className="h-7 w-7 shrink-0"
            aria-hidden="true"
            fill="none"
          >
            <rect width="32" height="32" rx="7" fill="#18202B" stroke="#263241" />
            <circle cx="16" cy="16" r="8.5" fill="#E11D48" />
            <path
              d="M11 10.5c3.5 2.5 5 7 5.5 11.5M14.5 9c3.5 2.5 5 7 5.5 11.5"
              stroke="#F4F1EA"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeDasharray="2 2"
            />
          </svg>
          <div className="flex flex-col leading-none">
            <span className="font-display text-xl font-extrabold uppercase tracking-wide text-pavilion-chalk sm:text-2xl">
              Krikbuzz <span className="text-pavilion-crimson">Live</span>
            </span>
            <span className="mt-0.5 text-[10px] font-medium uppercase tracking-widest text-pavilion-muted">
              Simulated Demo Match
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {aiStatus && aiStatus.configured !== null && (
            <span
              className={`hidden items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider sm:inline-flex ${
                aiStatus.configured && !aiStatus.circuitOpen
                  ? "border-pavilion-emerald/40 bg-pavilion-emerald/10 text-pavilion-emerald"
                  : aiStatus.configured && aiStatus.circuitOpen
                  ? "border-pavilion-amber/40 bg-pavilion-amber/10 text-pavilion-amber"
                  : "border-pavilion-border bg-pavilion-base text-pavilion-muted"
              }`}
              title={
                aiStatus.configured
                  ? `AI provider: ${aiStatus.provider}${aiStatus.circuitOpen ? " (cooldown)" : ""}`
                  : "AI provider is not configured on this server"
              }
            >
              {aiStatus.configured && !aiStatus.circuitOpen
                ? "AI Active"
                : aiStatus.configured
                ? "AI Degraded"
                : "AI Off"}
            </span>
          )}
          <span
            className="hidden tabular-nums rounded-full border border-pavilion-border bg-pavilion-base px-2.5 py-1 font-mono text-[10px] text-pavilion-muted md:inline-flex"
            title="Last synchronized delivery sequence number"
          >
            Synced #{lastSeq}
          </span>
          {push && (
            <button
              type="button"
              onClick={push.toggle}
              disabled={push.busy || !push.supported || push.serverEnabled === false || connectionState === "offline"}
              aria-pressed={push.subscribed}
              aria-label={
                !push.supported
                  ? "Wicket alerts not supported in this browser"
                  : push.subscribed
                  ? "Disable wicket push notifications"
                  : push.permission === "denied"
                  ? "Wicket notifications blocked in browser settings"
                  : "Enable wicket push notifications"
              }
              title={
                !push.supported
                  ? "Web Push notifications are not supported in this browser"
                  : push.serverEnabled === false
                  ? "Push notifications are not configured on this server"
                  : connectionState === "offline"
                  ? "Connect online to manage wicket alerts"
                  : push.permission === "denied"
                  ? "Notifications blocked — allow them in browser settings"
                  : push.subscribed
                  ? "Wicket alerts active (click to disable)"
                  : "Get push alerts when wickets fall"
              }
              className={`inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[10px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald disabled:opacity-45 ${
                push.subscribed
                  ? "border-pavilion-emerald/40 bg-pavilion-emerald/15 text-pavilion-emerald"
                  : push.permission === "denied"
                  ? "border-pavilion-crimson/40 bg-pavilion-crimson/10 text-pavilion-crimson"
                  : "border-pavilion-border bg-pavilion-base text-pavilion-muted hover:border-pavilion-emerald hover:text-pavilion-chalk"
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5 shrink-0"
                fill={push.subscribed ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
              </svg>
              <span className="hidden md:inline">
                {push.busy ? "…" : push.subscribed ? "Alerts On" : "Alerts"}
              </span>
            </button>
          )}
          {canInstall && onInstall && (
            <button
              type="button"
              onClick={onInstall}
              className="hidden rounded-lg border border-pavilion-emerald/40 bg-pavilion-emerald/10 px-2.5 py-1 text-[11px] font-semibold text-pavilion-emerald transition hover:bg-pavilion-emerald/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald sm:inline-flex"
            >
              Install
            </button>
          )}
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${st.cls}`}
            role="status"
            aria-live="polite"
          >
            <span className={`h-2 w-2 rounded-full ${st.dot}`} aria-hidden="true" />
            <span>{st.label}</span>
          </span>

          {user ? (
            <div className="flex items-center gap-2">
              <div className="hidden flex-col items-end leading-tight sm:flex">
                <span className="max-w-[120px] truncate text-xs font-semibold text-pavilion-chalk">
                  {user.name}
                </span>
                <span className="text-[10px] uppercase tracking-wider text-pavilion-emerald">
                  {user.role}
                </span>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="whitespace-nowrap rounded-lg border border-pavilion-border bg-pavilion-elevated px-2.5 py-1.5 text-xs font-medium text-pavilion-chalk transition hover:border-pavilion-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald"
              >
                Log out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenAuth}
              className="whitespace-nowrap rounded-lg bg-pavilion-emerald px-3 py-1.5 text-xs font-bold text-pavilion-base transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-chalk"
            >
              Sign in
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
