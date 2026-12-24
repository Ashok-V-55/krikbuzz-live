export function InningsSummaryCard({ summaries }) {
  if (!summaries || summaries.length === 0) return null;

  return (
    <section
      className="space-y-3"
      aria-label="AI Innings Summaries"
    >
      {summaries.map((s) => (
        <article
          key={`${s.cycle}-${s.innings}`}
          className="rounded-xl border border-pavilion-border bg-pavilion-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded bg-pavilion-emerald/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-pavilion-emerald">
                AI Summary
              </span>
              <h2 className="font-display text-base font-bold uppercase tracking-wide text-pavilion-chalk">
                Inn {s.innings} · {s.teamName}
              </h2>
            </div>
            <span className="tabular-nums font-mono text-xs text-pavilion-muted">
              {s.scoreText}
            </span>
          </div>

          {s.status === "ready" && s.highlights?.length === 3 ? (
            <ol className="mt-2.5 space-y-1.5 text-xs text-pavilion-chalk/90">
              {s.highlights.map((line, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-pavilion-elevated tabular-nums text-[10px] font-bold text-pavilion-emerald">
                    {idx + 1}
                  </span>
                  <span className="leading-relaxed">{line}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-2 text-xs italic text-pavilion-muted">
              Innings summary unavailable{s.errorReason ? `: ${s.errorReason}` : "."}
            </p>
          )}
        </article>
      ))}
    </section>
  );
}
