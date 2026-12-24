import { useCallback, useEffect, useState } from "react";
import { useAuth } from "../hooks/useAuth.jsx";
import { apiRequest } from "../lib/api.js";

const BUCKETS = [
  { id: "0-5", label: "0–5", hint: "Tight over" },
  { id: "6-10", label: "6–10", hint: "Par over" },
  { id: "11+", label: "11+", hint: "Big over" },
];

export function PredictionsPanel({ match, isOffline = false, onOpenAuth }) {
  const { isAuthenticated, token } = useAuth();
  const [selectedOver, setSelectedOver] = useState(null);
  const [selectedBucket, setSelectedBucket] = useState("6-10");
  const [myPredictions, setMyPredictions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const nextOpenOver = match?.nextPredictableOver ?? null;
  const activeInnings = match?.innings ?? 1;
  const maxOvers = match?.maxOvers ?? 20;

  useEffect(() => {
    if (nextOpenOver != null && (selectedOver == null || selectedOver < nextOpenOver)) {
      setSelectedOver(nextOpenOver);
    }
  }, [nextOpenOver, selectedOver]);

  const loadMine = useCallback(async () => {
    if (!isAuthenticated || !token || !match?.id) {
      setMyPredictions([]);
      return;
    }
    try {
      const data = await apiRequest(
        `/api/matches/${encodeURIComponent(match.id)}/predictions/me`,
        { token }
      );
      setMyPredictions(data.predictions || []);
    } catch {
      // non-fatal
    }
  }, [isAuthenticated, token, match?.id]);

  useEffect(() => {
    loadMine();
  }, [loadMine, match?.lastSeq, match?.cycle]);

  const alreadyPredictedForTarget = myPredictions.some(
    (p) =>
      p.cycle === match?.cycle &&
      p.innings === activeInnings &&
      p.over === selectedOver
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isOffline) return;
    if (!isAuthenticated) {
      onOpenAuth();
      return;
    }
    if (!match || selectedOver == null) return;

    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/matches/${encodeURIComponent(match.id)}/predictions`, {
        method: "POST",
        token,
        body: {
          innings: activeInnings,
          over: selectedOver,
          bucket: selectedBucket,
        },
      });
      setFeedback({
        type: "ok",
        text: `Locked in "${selectedBucket}" for Inn ${activeInnings} Over ${selectedOver}.`,
      });
      await loadMine();
    } catch (err) {
      setFeedback({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 p-4">
      <div>
        <h2 className="font-display text-lg font-bold uppercase tracking-wide text-pavilion-chalk">
          Predict Over Runs
        </h2>
        <p className="mt-0.5 text-xs text-pavilion-muted">
          10 pts exact · 3 pts adjacent bucket · locks on ball 1 of the over
        </p>
      </div>

      {isOffline && (
        <p
          className="rounded-lg border border-pavilion-amber/40 bg-pavilion-amber/10 px-2.5 py-1.5 text-[11px] text-pavilion-amber"
          role="status"
        >
          Predictions are unavailable while offline. Reconnect to place picks.
        </p>
      )}

      {nextOpenOver == null || match?.status !== "live" ? (
        <div className="rounded-lg border border-pavilion-border bg-pavilion-base p-4 text-center text-xs text-pavilion-muted">
          {match?.status === "live"
            ? "All overs in this innings have already started."
            : `Predictions reopen when play resumes (${match?.status?.replace("_", " ") || "waiting"}).`}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-3 rounded-lg border border-pavilion-border bg-pavilion-base p-3.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="pred-over" className="text-xs font-semibold text-pavilion-chalk">
              Inn {activeInnings} · Over
            </label>
            <select
              id="pred-over"
              disabled={isOffline}
              value={selectedOver ?? nextOpenOver}
              onChange={(e) => setSelectedOver(Number(e.target.value))}
              className="tabular-nums rounded-md border border-pavilion-border bg-pavilion-surface px-2.5 py-1 text-xs font-semibold text-pavilion-chalk focus:border-pavilion-emerald focus:outline-none disabled:opacity-50"
            >
              {Array.from(
                { length: Math.max(0, maxOvers - nextOpenOver + 1) },
                (_, i) => nextOpenOver + i
              ).map((ov) => (
                <option key={ov} value={ov}>
                  Over {ov} (open)
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Runs bucket">
            {BUCKETS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                disabled={isOffline}
                aria-checked={selectedBucket === b.id}
                onClick={() => setSelectedBucket(b.id)}
                className={`rounded-lg border px-2 py-2.5 text-center transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald disabled:opacity-50 ${
                  selectedBucket === b.id
                    ? "border-pavilion-emerald bg-pavilion-emerald/15 text-pavilion-emerald"
                    : "border-pavilion-border bg-pavilion-surface text-pavilion-chalk hover:border-pavilion-muted"
                }`}
              >
                <div className="font-display tabular-nums text-xl font-bold">{b.label}</div>
                <div className="text-[10px] text-pavilion-muted">{b.hint}</div>
              </button>
            ))}
          </div>

          {feedback && (
            <p
              className={`rounded-md border px-2.5 py-1.5 text-xs ${
                feedback.type === "ok"
                  ? "border-pavilion-emerald/40 bg-pavilion-emerald/10 text-pavilion-emerald"
                  : "border-pavilion-crimson/40 bg-pavilion-crimson/10 text-pavilion-crimson"
              }`}
              role="status"
            >
              {feedback.text}
            </p>
          )}

          {isAuthenticated ? (
            <button
              type="submit"
              disabled={isOffline || busy || alreadyPredictedForTarget}
              className="w-full rounded-lg bg-pavilion-emerald py-2 text-xs font-bold text-pavilion-base transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {isOffline
                ? "Offline — reconnect to submit"
                : alreadyPredictedForTarget
                ? `Submitted for Over ${selectedOver}`
                : busy
                ? "Submitting…"
                : `Submit Prediction (${selectedBucket})`}
            </button>
          ) : (
            <button
              type="button"
              disabled={isOffline}
              onClick={onOpenAuth}
              className="w-full rounded-lg border border-pavilion-emerald/50 bg-pavilion-emerald/10 py-2 text-xs font-bold text-pavilion-emerald hover:bg-pavilion-emerald/20 disabled:opacity-50"
            >
              {isOffline ? "Offline — sign in when connected" : "Sign in to submit predictions"}
            </button>
          )}
        </form>
      )}

      {/* User's prediction history */}
      <div>
        <h3 className="mb-2 text-[11px] font-bold uppercase tracking-widest text-pavilion-muted">
          Your Predictions
        </h3>
        {!isAuthenticated ? (
          <p className="text-xs text-pavilion-muted">Sign in to track your picks and points.</p>
        ) : myPredictions.length === 0 ? (
          <p className="text-xs text-pavilion-muted">No predictions placed yet.</p>
        ) : (
          <ul className="space-y-1.5">
            {myPredictions.slice(0, 8).map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-xs"
              >
                <span className="tabular-nums text-pavilion-chalk">
                  C{p.cycle} · I{p.innings} Ov {p.over}:{" "}
                  <strong className="text-pavilion-emerald">{p.bucket}</strong>
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {p.status === "scored" ? (
                    <>
                      <span className="text-[10px] text-pavilion-muted">
                        ({p.actualRuns} runs · {p.actualBucket})
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                          p.pointsAwarded === 10
                            ? "bg-pavilion-emerald/20 text-pavilion-emerald"
                            : p.pointsAwarded === 3
                            ? "bg-pavilion-amber/20 text-pavilion-amber"
                            : "bg-pavilion-elevated text-pavilion-muted"
                        }`}
                      >
                        +{p.pointsAwarded}
                      </span>
                    </>
                  ) : (
                    <span className="rounded bg-pavilion-elevated px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-pavilion-muted">
                      {p.status}
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
