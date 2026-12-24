import { useState } from "react";
import { apiRequest } from "../lib/api.js";
import { formatStrikeRate, getEventChipStyle } from "../lib/format.js";

export function Scoreboard({ match, isAdmin, token, isOffline = false, onAdminAction }) {
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState(null);

  if (!match) {
    return (
      <section
        className="rounded-xl border border-pavilion-border bg-pavilion-surface p-4 sm:p-5"
        aria-busy="true"
        aria-label="Loading live scoreboard"
      >
        <div className="h-5 w-48 animate-pulse rounded bg-pavilion-elevated" />
        <div className="mt-3 h-12 w-40 animate-pulse rounded bg-pavilion-elevated" />
        <div className="mt-4 grid grid-cols-3 gap-2">
          <div className="h-10 animate-pulse rounded bg-pavilion-elevated" />
          <div className="h-10 animate-pulse rounded bg-pavilion-elevated" />
          <div className="h-10 animate-pulse rounded bg-pavilion-elevated" />
        </div>
      </section>
    );
  }

  const battingTeam = match.teams?.[match.battingTeamKey] || match.teams?.home;
  const bowlingTeam = match.teams?.[match.bowlingTeamKey] || match.teams?.away;
  const firstInnings = match.inningsTotals?.find((i) => i.innings === 1);

  const runsNeeded =
    match.target != null ? Math.max(0, match.target - match.runs) : null;
  const ballsRemaining =
    match.target != null ? Math.max(0, (match.maxOvers || 20) * 6 - (match.legalBalls || 0)) : null;

  const statusText =
    match.status === "completed"
      ? match.resultText || "Match completed"
      : match.status === "innings_break"
      ? `Innings break · Target ${match.target}`
      : match.innings === 2 && runsNeeded != null
      ? `${battingTeam?.shortName} need ${runsNeeded} off ${ballsRemaining} balls`
      : match.tossText;

  const handleAdmin = async (payload) => {
    setSimBusy(true);
    setSimError(null);
    try {
      await apiRequest(`/api/matches/${encodeURIComponent(match.id)}/simulate`, {
        method: "POST",
        token,
        body: payload,
      });
      if (onAdminAction) onAdminAction();
    } catch (err) {
      setSimError(err.message);
    } finally {
      setSimBusy(false);
    }
  };

  return (
    <section
      className="overflow-hidden rounded-xl border border-pavilion-border bg-pavilion-surface"
      aria-label="Live match scoreboard"
    >
      {/* Top broadcast bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-pavilion-border bg-pavilion-elevated/60 px-4 py-2 text-[11px]">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-bold uppercase tracking-wider ${
              isOffline
                ? "bg-pavilion-amber/20 text-pavilion-amber border border-pavilion-amber/40"
                : match.status === "live"
                ? "bg-pavilion-crimson text-white"
                : "bg-pavilion-border text-pavilion-chalk"
            }`}
          >
            {isOffline
              ? "Offline Snapshot"
              : match.status === "live"
              ? "Live Sim"
              : match.status.replace("_", " ")}
          </span>
          <span className="font-medium text-pavilion-muted">
            T20 · {match.venue} · Cycle {match.cycle}
          </span>
        </div>
        <span className="tabular-nums font-mono text-[10px] text-pavilion-muted">
          SEQ #{match.lastSeq}
        </span>
      </div>

      {/* Main score display */}
      <div className="p-4 sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2.5">
              <span
                className="h-3 w-3 shrink-0 rounded-sm"
                style={{ backgroundColor: battingTeam?.color || "#10B981" }}
                aria-hidden="true"
              />
              <h1 className="font-display text-2xl font-bold uppercase tracking-wide text-pavilion-chalk sm:text-3xl">
                {battingTeam?.name}{" "}
                <span className="text-pavilion-muted">vs {bowlingTeam?.shortName}</span>
              </h1>
            </div>

            <div className="mt-1 flex flex-wrap items-baseline gap-3">
              <span className="font-display tabular-nums text-5xl font-extrabold leading-none tracking-tight text-pavilion-chalk sm:text-6xl">
                {match.runs}/{match.wickets}
              </span>
              <span className="font-display tabular-nums text-2xl font-bold text-pavilion-muted sm:text-3xl">
                ({match.overs} ov)
              </span>
              {firstInnings && match.innings === 2 && (
                <span className="rounded border border-pavilion-border bg-pavilion-base px-2 py-0.5 text-xs tabular-nums text-pavilion-muted">
                  1st Inn: {firstInnings.shortName} {firstInnings.runs}/{firstInnings.wickets} (
                  {firstInnings.overs})
                </span>
              )}
            </div>

            <p className="mt-2 text-xs font-medium text-pavilion-emerald sm:text-sm">
              {statusText}
            </p>
          </div>

          {/* Rates strip */}
          <div className="grid grid-cols-3 gap-2 sm:flex sm:gap-3">
            <div className="rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-center">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-pavilion-muted">
                CRR
              </div>
              <div className="font-display tabular-nums text-2xl font-bold text-pavilion-chalk">
                {Number(match.runRate || 0).toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-center">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-pavilion-muted">
                {match.requiredRunRate != null ? "RRR" : "Target"}
              </div>
              <div className="font-display tabular-nums text-2xl font-bold text-pavilion-amber">
                {match.requiredRunRate != null
                  ? Number(match.requiredRunRate).toFixed(2)
                  : match.target ?? "—"}
              </div>
            </div>
            <div className="rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-center">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-pavilion-muted">
                This Over
              </div>
              <div className="font-display tabular-nums text-2xl font-bold text-pavilion-chalk">
                {match.currentOverRuns ?? 0}
              </div>
            </div>
          </div>
        </div>

        {/* Crease batters & current bowler */}
        <div className="mt-4 grid gap-2 border-t border-pavilion-border pt-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
          {match.striker && (
            <div className="flex items-center justify-between rounded-lg bg-pavilion-base/80 px-3 py-2">
              <span className="truncate font-semibold text-pavilion-chalk">
                {match.striker.name}
                <span className="ml-1 text-pavilion-emerald" aria-label="on strike">
                  *
                </span>
              </span>
              <span className="tabular-nums font-medium text-pavilion-chalk">
                <strong>{match.striker.runs}</strong>
                <span className="text-pavilion-muted">
                  ({match.striker.balls}) · SR{" "}
                  {formatStrikeRate(match.striker.runs, match.striker.balls)}
                </span>
              </span>
            </div>
          )}

          {match.nonStriker && (
            <div className="flex items-center justify-between rounded-lg bg-pavilion-base/50 px-3 py-2">
              <span className="truncate font-medium text-pavilion-muted">
                {match.nonStriker.name}
              </span>
              <span className="tabular-nums text-pavilion-muted">
                <strong className="text-pavilion-chalk">{match.nonStriker.runs}</strong>(
                {match.nonStriker.balls}) · SR{" "}
                {formatStrikeRate(match.nonStriker.runs, match.nonStriker.balls)}
              </span>
            </div>
          )}

          {match.bowler && (
            <div className="flex items-center justify-between rounded-lg bg-pavilion-elevated/60 px-3 py-2 sm:col-span-2 lg:col-span-1">
              <span className="truncate font-medium text-pavilion-chalk">
                <span className="mr-1.5 text-[10px] uppercase tracking-wider text-pavilion-muted">
                  Bowl
                </span>
                {match.bowler.name}
              </span>
              <span className="tabular-nums text-pavilion-chalk">
                <strong>
                  {match.bowler.wickets}-{match.bowler.runs}
                </strong>{" "}
                <span className="text-pavilion-muted">({match.bowler.overs})</span>
              </span>
            </div>
          )}
        </div>

        {/* Recent deliveries strip */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-pavilion-muted">
            Recent
          </span>
          {(match.recentEvents || []).length === 0 ? (
            <span className="text-xs text-pavilion-muted">Waiting for first ball…</span>
          ) : (
            (match.recentEvents || []).map((ev, idx) => (
              <span
                key={`${idx}-${ev}`}
                className={`inline-flex h-7 min-w-[28px] items-center justify-center rounded-md border px-1.5 tabular-nums text-[11px] font-semibold ${getEventChipStyle(
                  ev
                )}`}
              >
                {ev}
              </span>
            ))
          )}
        </div>

        {/* Admin controls (strictly visible to server-verified admins) */}
        {isAdmin && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-pavilion-border pt-3">
            <span className="text-[10px] font-bold uppercase tracking-wider text-pavilion-amber">
              Admin
            </span>
            <button
              type="button"
              disabled={simBusy || isOffline}
              onClick={() => handleAdmin({ action: "ball" })}
              className="rounded border border-pavilion-border bg-pavilion-elevated px-2.5 py-1 text-[11px] font-semibold hover:border-pavilion-emerald disabled:opacity-50"
            >
              +1 Ball
            </button>
            <button
              type="button"
              disabled={simBusy || isOffline}
              onClick={() => handleAdmin({ action: match.simAutoRun ? "pause" : "resume" })}
              className="rounded border border-pavilion-border bg-pavilion-elevated px-2.5 py-1 text-[11px] font-semibold hover:border-pavilion-amber disabled:opacity-50"
            >
              {match.simAutoRun ? "Pause Sim" : "Resume Sim"}
            </button>
            <button
              type="button"
              disabled={simBusy || isOffline}
              onClick={() => handleAdmin({ action: "restart" })}
              className="rounded border border-pavilion-crimson/40 bg-pavilion-crimson/10 px-2.5 py-1 text-[11px] font-semibold text-pavilion-crimson hover:bg-pavilion-crimson/20 disabled:opacity-50"
            >
              New Cycle
            </button>
            {simError && <span className="text-xs text-pavilion-crimson">{simError}</span>}
          </div>
        )}
      </div>
    </section>
  );
}
