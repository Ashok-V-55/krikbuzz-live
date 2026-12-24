import { useState } from "react";
import { useAuth } from "../hooks/useAuth.jsx";
import { useVoiceAsk } from "../hooks/useVoiceAsk.js";
import { apiRequest } from "../lib/api.js";

const STARTERS = [
  "Who is the top scorer?",
  "Leading wicket taker?",
  "What is the run rate?",
  "Last 6 deliveries?",
  "Who won the 2011 World Cup?",
];

export function AskMatch({ matchId, isOffline = false }) {
  const { token } = useAuth();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState([]);
  const [error, setError] = useState(null);

  const voice = useVoiceAsk({
    isOffline,
    onTranscript: (text) => {
      setQuestion(text.slice(0, 300));
      setError(null);
    },
  });

  const ask = async (qText) => {
    if (isOffline) return;
    const clean = qText.trim();
    if (clean.length < 3) return;
    voice.stopListening();
    voice.clearVoiceFeedback();
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: "POST",
        token: token || undefined,
        body: { question: clean },
      });
      const entry = { question: clean, ...res, id: Date.now() };
      setHistory((prev) => [entry, ...prev].slice(0, 8));
      setQuestion("");
      if (voice.autoSpeak && voice.ttsSupported && res.answer) {
        voice.speak(res.answer, entry.id);
      }
    } catch (err) {
      setError(err.message || "Unable to answer right now.");
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    ask(question);
  };

  const micDisabled = isOffline || busy || !voice.sttSupported;

  return (
    <section
      className="rounded-xl border border-pavilion-border bg-pavilion-surface p-4"
      aria-label="Ask the Match AI"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-bold uppercase tracking-wide text-pavilion-chalk">
            Ask the Match
          </h2>
          <p className="text-[11px] text-pavilion-muted">
            Grounded strictly in live stored match stats — refuses unstored questions
          </p>
        </div>

        {/* Optional TTS preference toggle + active Stop control */}
        {voice.ttsSupported && (
          <div className="flex items-center gap-2">
            {voice.isSpeaking && (
              <button
                type="button"
                onClick={voice.stopSpeaking}
                className="rounded-full border border-pavilion-amber/50 bg-pavilion-amber/15 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-pavilion-amber hover:bg-pavilion-amber/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-amber"
              >
                Stop audio
              </button>
            )}
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-pavilion-muted">
              <input
                type="checkbox"
                checked={voice.autoSpeak}
                disabled={isOffline}
                onChange={(e) => {
                  const checked = e.target.checked;
                  voice.setAutoSpeak(checked);
                  if (!checked) voice.stopSpeaking();
                }}
                className="h-3.5 w-3.5 rounded border-pavilion-border bg-pavilion-base accent-emerald-500"
              />
              <span>Read aloud</span>
            </label>
          </div>
        )}
      </div>

      {isOffline && (
        <p
          className="mt-2.5 rounded-lg border border-pavilion-amber/40 bg-pavilion-amber/10 px-2.5 py-1.5 text-[11px] text-pavilion-amber"
          role="status"
        >
          Ask the Match requires an internet connection. Offline scorecard remains viewable above.
        </p>
      )}

      {/* Starter chips */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {STARTERS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={busy || isOffline}
            onClick={() => ask(s)}
            className="rounded-full border border-pavilion-border bg-pavilion-base px-2.5 py-1 text-[11px] text-pavilion-muted transition hover:border-pavilion-emerald hover:text-pavilion-chalk disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="mt-3 flex items-center gap-2">
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about this match
        </label>
        <input
          id="ask-input"
          type="text"
          maxLength={300}
          disabled={isOffline}
          value={question}
          onChange={(e) => {
            setQuestion(e.target.value);
            if (voice.voiceNotice || voice.voiceError) voice.clearVoiceFeedback();
          }}
          placeholder={
            isOffline
              ? "Offline — AI questions disabled"
              : voice.isListening
              ? "Listening for your cricket question…"
              : "Ask about scores, top batters, bowlers, run rate…"
          }
          className="min-w-0 flex-1 rounded-lg border border-pavilion-border bg-pavilion-base px-3 py-2 text-xs text-pavilion-chalk focus:border-pavilion-emerald focus:outline-none disabled:opacity-50"
        />

        {/* Accessible microphone button (explicit click only; never records continuously) */}
        <button
          type="button"
          onClick={voice.toggleListening}
          disabled={micDisabled}
          aria-pressed={voice.isListening}
          aria-label={
            !voice.sttSupported
              ? "Voice input not supported in this browser"
              : voice.isListening
              ? "Stop listening"
              : "Ask by voice"
          }
          title={
            isOffline
              ? "Voice input unavailable while offline"
              : !voice.sttSupported
              ? "Voice input is not supported in this browser — type your question instead"
              : voice.isListening
              ? "Stop listening"
              : "Speak a question (click once per question)"
          }
          className={`inline-flex h-[34px] min-w-[38px] shrink-0 items-center justify-center rounded-lg border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald disabled:opacity-45 ${
            voice.isListening
              ? "border-pavilion-crimson bg-pavilion-crimson text-white motion-safe:animate-pulse"
              : "border-pavilion-border bg-pavilion-base text-pavilion-chalk hover:border-pavilion-emerald hover:text-pavilion-emerald"
          }`}
        >
          <svg
            viewBox="0 0 24 24"
            className="h-4 w-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" x2="12" y1="19" y2="22" />
          </svg>
        </button>

        <button
          type="submit"
          disabled={isOffline || busy || question.trim().length < 3}
          className="h-[34px] shrink-0 rounded-lg bg-pavilion-emerald px-3.5 text-xs font-bold text-pavilion-base transition hover:bg-emerald-400 disabled:opacity-50"
        >
          {busy ? "Checking…" : "Ask"}
        </button>
      </form>

      {/* Voice state & live interim transcript indicators */}
      <div className="mt-2 min-h-[16px]" aria-live="polite">
        {voice.isListening && (
          <p className="text-[11px] font-medium text-pavilion-crimson">
            Listening…{" "}
            {voice.interimTranscript && (
              <span className="font-normal text-pavilion-chalk/80">
                “{voice.interimTranscript}”
              </span>
            )}
          </p>
        )}
        {!voice.isListening && busy && (
          <p className="text-[11px] text-pavilion-emerald">Processing your question…</p>
        )}
        {!voice.isListening && !busy && voice.isSpeaking && (
          <p className="text-[11px] text-pavilion-amber">Speaking answer aloud…</p>
        )}
        {!voice.isListening && !busy && !voice.isSpeaking && voice.voiceNotice && (
          <p className="text-[11px] text-pavilion-emerald">{voice.voiceNotice}</p>
        )}
        {!isOffline && !voice.sttSupported && !voice.voiceError && (
          <p className="text-[11px] text-pavilion-muted">
            Voice input isn&apos;t supported in this browser — type your question above.
          </p>
        )}
      </div>

      {voice.voiceError && (
        <p
          className="mt-1.5 rounded border border-pavilion-amber/40 bg-pavilion-amber/10 px-2.5 py-1.5 text-xs text-pavilion-amber"
          role="alert"
        >
          {voice.voiceError}
        </p>
      )}

      {error && (
        <p
          className="mt-2 rounded border border-pavilion-crimson/40 bg-pavilion-crimson/10 px-2.5 py-1.5 text-xs text-pavilion-crimson"
          role="alert"
        >
          {error}
        </p>
      )}

      {history.length > 0 && (
        <div className="mt-3 space-y-2">
          {history.map((item) => {
            const isThisSpeaking = voice.speakingId === item.id;
            return (
              <article
                key={item.id}
                className="rounded-lg border border-pavilion-border bg-pavilion-base p-3 text-xs"
              >
                <p className="font-semibold text-pavilion-chalk">{item.question}</p>
                <p className="mt-1.5 leading-relaxed text-pavilion-chalk/90">{item.answer}</p>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                  <span
                    className={`rounded px-1.5 py-0.5 font-semibold uppercase tracking-wider ${
                      item.refused
                        ? "bg-pavilion-amber/15 text-pavilion-amber"
                        : item.source === "ai"
                        ? "bg-pavilion-emerald/15 text-pavilion-emerald"
                        : "bg-pavilion-elevated text-pavilion-muted"
                    }`}
                  >
                    {item.refused
                      ? "Out of scope / refused"
                      : item.source === "ai"
                      ? "AI · Grounded"
                      : "Verified Match Stats"}
                  </span>

                  {voice.ttsSupported && !isOffline && (
                    <button
                      type="button"
                      onClick={() =>
                        isThisSpeaking ? voice.stopSpeaking() : voice.speak(item.answer, item.id)
                      }
                      aria-label={isThisSpeaking ? "Stop speaking answer" : "Play answer aloud"}
                      className="rounded border border-pavilion-border bg-pavilion-surface px-2 py-0.5 font-semibold text-pavilion-chalk transition hover:border-pavilion-emerald hover:text-pavilion-emerald focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pavilion-emerald"
                    >
                      {isThisSpeaking ? "Stop" : "Replay"}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
