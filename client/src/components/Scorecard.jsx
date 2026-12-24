import { useState } from "react";

export function Scorecard({ scorecard }) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  if (!scorecard || scorecard.length === 0) {
    return (
      <div className="p-8 text-center text-sm text-pavilion-muted">
        Scorecard will appear once the match starts.
      </div>
    );
  }

  const safeIdx = selectedIdx < scorecard.length ? selectedIdx : scorecard.length - 1;
  const inn = scorecard[safeIdx];

  return (
    <div className="p-4">
      {/* Innings tabs */}
      {scorecard.length > 1 && (
        <div className="mb-4 flex gap-2" role="tablist" aria-label="Innings scorecard selector">
          {scorecard.map((sc, idx) => (
            <button
              key={sc.innings}
              type="button"
              role="tab"
              aria-selected={safeIdx === idx}
              onClick={() => setSelectedIdx(idx)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald ${
                safeIdx === idx
                  ? "border-pavilion-emerald bg-pavilion-emerald/15 text-pavilion-emerald"
                  : "border-pavilion-border bg-pavilion-base text-pavilion-muted hover:text-pavilion-chalk"
              }`}
            >
              {sc.shortName} {sc.runs}/{sc.wickets} ({sc.overs})
            </button>
          ))}
        </div>
      )}

      {/* Batting Table */}
      <h3 className="mb-2 text-xs font-bold uppercase tracking-widest text-pavilion-muted">
        Batting — {inn.teamName}
      </h3>
      <div className="overflow-x-auto rounded-lg border border-pavilion-border">
        <table className="w-full min-w-[420px] text-left text-xs">
          <thead className="bg-pavilion-elevated/70 text-[10px] uppercase tracking-wider text-pavilion-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Batter</th>
              <th className="px-2 py-2 text-right font-semibold">R</th>
              <th className="px-2 py-2 text-right font-semibold">B</th>
              <th className="px-2 py-2 text-right font-semibold">4s</th>
              <th className="px-2 py-2 text-right font-semibold">6s</th>
              <th className="px-3 py-2 text-right font-semibold">SR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pavilion-border">
            {inn.batting.map((b) => (
              <tr key={b.playerId} className={b.isStriker ? "bg-pavilion-emerald/5" : ""}>
                <td className="px-3 py-2">
                  <div className="font-semibold text-pavilion-chalk">
                    {b.name}
                    {b.isStriker && (
                      <span className="ml-1 text-pavilion-emerald" aria-label="striker">
                        *
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-pavilion-muted">
                    {b.isOut ? b.dismissal : "not out"}
                  </div>
                </td>
                <td className="tabular-nums px-2 py-2 text-right font-bold text-pavilion-chalk">
                  {b.runs}
                </td>
                <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                  {b.balls}
                </td>
                <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                  {b.fours}
                </td>
                <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                  {b.sixes}
                </td>
                <td className="tabular-nums px-3 py-2 text-right text-pavilion-muted">
                  {b.strikeRate.toFixed(1)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-pavilion-border bg-pavilion-base/70 text-[11px]">
            <tr>
              <td className="px-3 py-2 font-medium text-pavilion-muted" colSpan={6}>
                Extras: <span className="text-pavilion-chalk">{inn.extras?.total || 0}</span> (wd{" "}
                {inn.extras?.wides || 0}, nb {inn.extras?.noBalls || 0}) · Total:{" "}
                <strong className="tabular-nums text-pavilion-chalk">
                  {inn.runs}/{inn.wickets} ({inn.overs} ov, RR {inn.runRate.toFixed(2)})
                </strong>
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Bowling Table */}
      <h3 className="mb-2 mt-5 text-xs font-bold uppercase tracking-widest text-pavilion-muted">
        Bowling
      </h3>
      <div className="overflow-x-auto rounded-lg border border-pavilion-border">
        <table className="w-full min-w-[400px] text-left text-xs">
          <thead className="bg-pavilion-elevated/70 text-[10px] uppercase tracking-wider text-pavilion-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Bowler</th>
              <th className="px-2 py-2 text-right font-semibold">O</th>
              <th className="px-2 py-2 text-right font-semibold">R</th>
              <th className="px-2 py-2 text-right font-semibold">W</th>
              <th className="px-2 py-2 text-right font-semibold">WD</th>
              <th className="px-3 py-2 text-right font-semibold">Econ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-pavilion-border">
            {inn.bowling.map((bw) => (
              <tr key={bw.playerId}>
                <td className="px-3 py-2 font-semibold text-pavilion-chalk">{bw.name}</td>
                <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                  {bw.overs}
                </td>
                <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                  {bw.runs}
                </td>
                <td className="tabular-nums px-2 py-2 text-right font-bold text-pavilion-crimson">
                  {bw.wickets}
                </td>
                <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                  {bw.wides}
                </td>
                <td className="tabular-nums px-3 py-2 text-right text-pavilion-muted">
                  {bw.economy.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Fall of wickets */}
      {inn.fallOfWickets && inn.fallOfWickets.length > 0 && (
        <div className="mt-4">
          <h3 className="mb-1.5 text-xs font-bold uppercase tracking-widest text-pavilion-muted">
            Fall of Wickets
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {inn.fallOfWickets.map((f) => (
              <span
                key={f.wicket}
                className="rounded border border-pavilion-border bg-pavilion-base px-2 py-1 tabular-nums text-[11px] text-pavilion-muted"
              >
                <strong className="text-pavilion-chalk">
                  {f.wicket}-{f.score}
                </strong>{" "}
                ({f.batterName}, {f.overLabel})
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Over-by-over runs visualization (color-coded by prediction bucket) */}
      {inn.overRuns && inn.overRuns.length > 0 && (() => {
        const maxRuns = Math.max(12, ...inn.overRuns.map((o) => o.runs));
        return (
          <div className="mt-5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-widest text-pavilion-muted">
                Over-by-Over Runs
              </h3>
              <div className="flex items-center gap-3 text-[10px] text-pavilion-muted">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-pavilion-border" aria-hidden="true" />
                  0–5
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-pavilion-emerald" aria-hidden="true" />
                  6–10
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-sm bg-pavilion-amber" aria-hidden="true" />
                  11+
                </span>
              </div>
            </div>
            <div
              className="overflow-x-auto rounded-lg border border-pavilion-border bg-pavilion-base p-3"
              role="img"
              aria-label={`Over by over runs chart for ${inn.teamName}`}
            >
              <div className="flex h-28 min-w-[260px] items-end gap-1.5">
                {inn.overRuns.map((ov) => {
                  const pct = Math.max(6, Math.round((ov.runs / maxRuns) * 100));
                  const barColor =
                    ov.runs >= 11
                      ? "bg-pavilion-amber"
                      : ov.runs >= 6
                      ? "bg-pavilion-emerald"
                      : "bg-pavilion-border";
                  return (
                    <div
                      key={ov.over}
                      className="flex h-full min-w-[20px] flex-1 flex-col items-center justify-end gap-1"
                      aria-label={`Over ${ov.over}: ${ov.runs} runs`}
                    >
                      <span className="tabular-nums text-[10px] font-semibold text-pavilion-chalk">
                        {ov.runs}
                      </span>
                      <div className="flex h-16 w-full items-end">
                        <div
                          className={`w-full rounded-t ${barColor} transition-all`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="tabular-nums text-[9px] text-pavilion-muted">
                        {ov.over}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
