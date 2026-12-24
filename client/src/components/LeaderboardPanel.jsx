import { useAuth } from "../hooks/useAuth.jsx";

export function LeaderboardPanel({ leaderboard, onRefresh, onGoPredict = null }) {
  const { user } = useAuth();

  return (
    <div className="p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-pavilion-chalk">
            Prediction Leaderboard
          </h2>
          <p className="text-[11px] text-pavilion-muted">Live cumulative rankings across cycles</p>
        </div>
        <button
          type="button"
          onClick={() => onRefresh("all")}
          className="rounded border border-pavilion-border bg-pavilion-base px-2 py-1 text-[10px] font-semibold text-pavilion-muted hover:text-pavilion-chalk"
        >
          Refresh
        </button>
      </div>

      {!leaderboard || leaderboard.length === 0 ? (
        <div className="rounded-lg border border-pavilion-border bg-pavilion-base p-6 text-center">
          <p className="text-xs font-medium text-pavilion-chalk">No scored predictions yet</p>
          <p className="mt-1 text-[11px] text-pavilion-muted">
            Rankings update live as soon as an over finishes.
          </p>
          {onGoPredict && (
            <button
              type="button"
              onClick={onGoPredict}
              className="mt-3 rounded-lg bg-pavilion-emerald px-3.5 py-1.5 text-xs font-bold text-pavilion-base transition hover:bg-emerald-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-chalk"
            >
              Make your first prediction →
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-pavilion-border">
          <table className="w-full text-left text-xs">
            <thead className="bg-pavilion-elevated/70 text-[10px] uppercase tracking-wider text-pavilion-muted">
              <tr>
                <th className="px-2.5 py-2 font-semibold">#</th>
                <th className="px-2.5 py-2 font-semibold">Fan</th>
                <th className="px-2 py-2 text-right font-semibold">10s</th>
                <th className="px-2 py-2 text-right font-semibold">3s</th>
                <th className="px-3 py-2 text-right font-semibold">Pts</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pavilion-border">
              {leaderboard.map((row) => {
                const isMe = user && row.userId === user.id;
                return (
                  <tr
                    key={row.userId}
                    className={isMe ? "bg-pavilion-emerald/10" : "hover:bg-pavilion-elevated/30"}
                  >
                    <td className="tabular-nums px-2.5 py-2 font-bold text-pavilion-muted">
                      {row.rank === 1 ? (
                        <span className="text-pavilion-amber">1</span>
                      ) : (
                        row.rank
                      )}
                    </td>
                    <td className="max-w-[130px] truncate px-2.5 py-2 font-semibold text-pavilion-chalk">
                      {row.name}
                      {isMe && <span className="ml-1 text-[10px] text-pavilion-emerald">(you)</span>}
                    </td>
                    <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                      {row.exactHits}
                    </td>
                    <td className="tabular-nums px-2 py-2 text-right text-pavilion-muted">
                      {row.adjacentHits}
                    </td>
                    <td className="tabular-nums px-3 py-2 text-right font-bold text-pavilion-emerald">
                      {row.points}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
