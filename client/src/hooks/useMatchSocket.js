import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../lib/api.js";
import {
  loadLastSeq,
  loadPublicScorecard,
  saveLastSeq,
  savePublicScorecard,
} from "../lib/storage.js";

const MAX_DISPLAY_BALLS = 80;
const BASE_RECONNECT_MS = 500;
const MAX_RECONNECT_MS = 15_000;

function buildWsUrl(matchId, since) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const base = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}`;
  return since !== null && since >= 0 ? `${base}&since=${since}` : base;
}

/**
 * Reliable real-time match hook:
 * - Reconciles REST snapshot + WebSocket replay seamlessly
 * - Tracks `highestSeq` so stale/replayed balls NEVER overwrite newer scoreboard state
 * - Deduplicates deliveries by `seq`
 * - Detects sequence gaps in LIVE mode and backfills via REST
 * - Patches async AI commentary updates in-place by `seq`
 * - Reconnects with jittered exponential backoff & responds to browser offline/online
 */
export function useMatchSocket(matchId = "demo") {
  const cachedSnapshotRef = useRef(loadPublicScorecard(matchId));
  const initialLastSeq = Math.max(
    loadLastSeq(matchId) ?? 0,
    cachedSnapshotRef.current?.lastSeq ?? 0
  );

  const [match, setMatch] = useState(() => cachedSnapshotRef.current?.match ?? null);
  const [scorecard, setScorecard] = useState(() => cachedSnapshotRef.current?.scorecard ?? []);
  const [balls, setBalls] = useState([]);
  const [chatMessages, setChatMessages] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [inningsSummaries, setInningsSummaries] = useState(
    () => cachedSnapshotRef.current?.inningsSummaries ?? []
  );
  const [connectionState, setConnectionState] = useState(() =>
    typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "connecting"
  ); // connecting | syncing | live | reconnecting | offline | error
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [initialLoading, setInitialLoading] = useState(() => !cachedSnapshotRef.current);
  const [loadError, setLoadError] = useState(null);
  const [scoreAnnouncement, setScoreAnnouncement] = useState("");
  const [wicketAnnouncement, setWicketAnnouncement] = useState("");
  const [lastSyncedSeq, setLastSyncedSeq] = useState(initialLastSeq);
  const [lastSyncedAt, setLastSyncedAt] = useState(() => cachedSnapshotRef.current?.savedAt ?? null);
  const [isUsingCachedScorecard, setIsUsingCachedScorecard] = useState(
    () => Boolean(cachedSnapshotRef.current) && typeof navigator !== "undefined" && !navigator.onLine
  );
  const [freshEventSeq, setFreshEventSeq] = useState(null);
  const [aiStatus, setAiStatus] = useState({
    provider: "unknown",
    configured: null,
    circuitOpen: false,
  });

  const highestSeqRef = useRef(initialLastSeq);
  const consecutiveWsFailuresRef = useRef(0);
  const offlineCacheActiveRef = useRef(
    Boolean(cachedSnapshotRef.current) && typeof navigator !== "undefined" && !navigator.onLine
  );
  const latestMatchRef = useRef(cachedSnapshotRef.current?.match ?? null);
  const latestScorecardRef = useRef(cachedSnapshotRef.current?.scorecard ?? []);
  const latestSummariesRef = useRef(cachedSnapshotRef.current?.inningsSummaries ?? []);
  const seenSeqsRef = useRef(new Set());
  const isLiveRef = useRef(false);
  const backfillInFlightRef = useRef(false);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const mountedRef = useRef(true);

  const refreshAiStatus = useCallback(async () => {
    try {
      const res = await apiRequest("/api/ai/status");
      if (!mountedRef.current) return;
      setAiStatus({
        provider: res.provider || "disabled",
        configured: Boolean(res.configured),
        circuitOpen: Boolean(res.commentary?.circuitOpen),
      });
    } catch {
      if (!mountedRef.current) return;
      // Do NOT falsely claim "AI Off" when simply offline/unreachable
      setAiStatus((prev) => ({ ...prev }));
    }
  }, []);

  const persistPublicSnapshot = useCallback(
    (nextMatch, nextScorecard, nextSummaries, nextSeq, savedAtIso) => {
      const m = nextMatch ?? latestMatchRef.current;
      const sc = Array.isArray(nextScorecard) ? nextScorecard : latestScorecardRef.current;
      const sm = Array.isArray(nextSummaries) ? nextSummaries : latestSummariesRef.current;
      if (m) latestMatchRef.current = m;
      if (Array.isArray(sc)) latestScorecardRef.current = sc;
      if (Array.isArray(sm)) latestSummariesRef.current = sm;
      if (m && Array.isArray(sc) && sc.length > 0) {
        const ts = savedAtIso || new Date().toISOString();
        savePublicScorecard(matchId, {
          match: m,
          scorecard: sc,
          inningsSummaries: sm,
          lastSeq: nextSeq ?? m.lastSeq ?? highestSeqRef.current,
          savedAt: ts,
        });
        setLastSyncedAt(ts);
      }
    },
    [matchId]
  );

  const refreshMatchDetail = useCallback(async () => {
    try {
      const { data: detail, fromOfflineCache } = await apiRequest(
        `/api/matches/${encodeURIComponent(matchId)}`,
        { withMeta: true }
      );
      if (!mountedRef.current) return;
      const incomingSeq = detail.match?.lastSeq ?? 0;
      const shouldKeepPrev =
        latestMatchRef.current &&
        (detail.match.cycle < latestMatchRef.current.cycle ||
          (detail.match.cycle === latestMatchRef.current.cycle &&
            incomingSeq < (latestMatchRef.current.lastSeq ?? 0)));

      if (!shouldKeepPrev) {
        latestMatchRef.current = detail.match;
        setMatch(detail.match);
      }
      if (Array.isArray(detail.scorecard) && incomingSeq >= highestSeqRef.current) {
        latestScorecardRef.current = detail.scorecard;
        setScorecard(detail.scorecard);
      }
      if (Array.isArray(detail.inningsSummaries)) {
        latestSummariesRef.current = detail.inningsSummaries;
        setInningsSummaries(detail.inningsSummaries);
      }
      if (fromOfflineCache || !navigator.onLine) {
        offlineCacheActiveRef.current = true;
        setIsUsingCachedScorecard(true);
        setConnectionState("offline");
        if (incomingSeq > highestSeqRef.current) {
          highestSeqRef.current = incomingSeq;
          setLastSyncedSeq(incomingSeq);
        }
      } else {
        if (!offlineCacheActiveRef.current) {
          setIsUsingCachedScorecard(false);
        }
        if (incomingSeq > highestSeqRef.current) {
          highestSeqRef.current = incomingSeq;
          saveLastSeq(matchId, incomingSeq);
          setLastSyncedSeq(incomingSeq);
        }
        persistPublicSnapshot(
          shouldKeepPrev ? latestMatchRef.current : detail.match,
          detail.scorecard || latestScorecardRef.current,
          detail.inningsSummaries || latestSummariesRef.current,
          highestSeqRef.current
        );
      }
      setLoadError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      if (latestMatchRef.current) {
        offlineCacheActiveRef.current = true;
        setIsUsingCachedScorecard(true);
        setConnectionState("offline");
      } else {
        setLoadError(err.message || "Unable to load match data.");
      }
    }
  }, [matchId, persistPublicSnapshot]);

  const refreshLeaderboard = useCallback(
    async (cycle = "all") => {
      try {
        const res = await apiRequest(
          `/api/matches/${encodeURIComponent(matchId)}/leaderboard?cycle=${encodeURIComponent(
            cycle
          )}`
        );
        if (!mountedRef.current) return;
        setLeaderboard(res.leaderboard || []);
      } catch {
        // non-fatal
      }
    },
    [matchId]
  );

  const refreshChat = useCallback(async () => {
    try {
      const res = await apiRequest(`/api/matches/${encodeURIComponent(matchId)}/chat?limit=60`);
      if (!mountedRef.current) return;
      setChatMessages(res.messages || []);
    } catch {
      // non-fatal
    }
  }, [matchId]);

  const mergeBall = useCallback(
    (incoming) => {
      if (!incoming || !Number.isInteger(incoming.seq)) return;

      const isNewHighest = incoming.seq > highestSeqRef.current;
      if (isNewHighest) {
        highestSeqRef.current = incoming.seq;
        saveLastSeq(matchId, incoming.seq);
        setLastSyncedSeq(incoming.seq);
        if (
          isLiveRef.current &&
          (incoming.isWicket || incoming.eventCode === "4" || incoming.eventCode === "6")
        ) {
          setFreshEventSeq(incoming.seq);
        }
      }

      if (!seenSeqsRef.current.has(incoming.seq)) {
        seenSeqsRef.current.add(incoming.seq);
        setBalls((prev) => {
          const next = [...prev, incoming];
          next.sort((a, b) => b.seq - a.seq);
          return next.slice(0, MAX_DISPLAY_BALLS);
        });
      }

      // Only advance live match snapshot when ball is strictly newer (no stale overwrite!)
      if (isNewHighest && incoming.scoreAfter) {
        setMatch((prev) => {
          if (!prev) return prev;
          if (incoming.cycle < prev.cycle) return prev;
          const prevSeq = prev.lastSeq ?? 0;
          if (incoming.cycle === prev.cycle && incoming.seq < prevSeq) return prev;

          const chip =
            incoming.extraType === "wide"
              ? "WD"
              : incoming.extraType === "no_ball"
              ? `NB${incoming.runsOffBat > 0 ? `+${incoming.runsOffBat}` : ""}`
              : incoming.isWicket
              ? "W"
              : String(incoming.runsOffBat);

          const sameInnings = incoming.cycle === prev.cycle && incoming.innings === prev.innings;
          const nextEvents = sameInnings
            ? [...(prev.recentEvents || []).slice(-11), chip]
            : [chip];

          return {
            ...prev,
            cycle: incoming.cycle,
            innings: incoming.innings,
            lastSeq: incoming.seq,
            runs: incoming.scoreAfter.runs,
            wickets: incoming.scoreAfter.wickets,
            legalBalls: incoming.scoreAfter.legalBalls,
            overs: incoming.scoreAfter.overs,
            runRate: incoming.scoreAfter.runRate,
            currentOver: incoming.over,
            currentStartedOver: Math.max(sameInnings ? prev.currentStartedOver || 0 : 0, incoming.over),
            nextPredictableOver:
              incoming.over < (prev.maxOvers || 20) ? incoming.over + 1 : null,
            currentOverRuns: incoming.scoreAfter.overRuns,
            recentEvents: nextEvents,
          };
        });

        // Screen-reader announcements for live updates
        if (isLiveRef.current) {
          if (incoming.isWicket) {
            setWicketAnnouncement(
              `Wicket! ${incoming.batterName} out ${incoming.wicketType || ""}. Score ${incoming.scoreAfter.runs} for ${incoming.scoreAfter.wickets} in ${incoming.scoreAfter.overs} overs.`
            );
          } else {
            setScoreAnnouncement(
              `${incoming.overLabel}: ${incoming.totalRuns} run${incoming.totalRuns === 1 ? "" : "s"}. Score ${incoming.scoreAfter.runs} for ${incoming.scoreAfter.wickets}.`
            );
          }
        }
      }
    },
    [matchId]
  );

  const patchCommentary = useCallback((update) => {
    if (!update || !Number.isInteger(update.seq)) return;
    setBalls((prev) =>
      prev.map((b) =>
        b.seq === update.seq
          ? {
              ...b,
              commentary: update.commentary ?? b.commentary,
              commentaryStatus: update.commentaryStatus || b.commentaryStatus,
              commentarySource: update.commentarySource ?? b.commentarySource,
              commentaryProvider: update.commentaryProvider ?? b.commentaryProvider,
              commentaryModel: update.commentaryModel ?? b.commentaryModel,
            }
          : b
      )
    );
  }, []);

  const backfillGap = useCallback(
    async (fromSeq) => {
      if (backfillInFlightRef.current) return;
      backfillInFlightRef.current = true;
      try {
        let cursor = fromSeq;
        for (let page = 0; page < 5; page += 1) {
          const data = await apiRequest(
            `/api/matches/${encodeURIComponent(matchId)}/balls?since=${cursor}&limit=500`
          );
          if (!mountedRef.current) return;
          for (const ball of data.balls || []) {
            mergeBall(ball);
          }
          if (!data.hasMore) break;
          cursor = data.nextSince;
        }
      } catch {
        // will retry on next reconnect
      } finally {
        backfillInFlightRef.current = false;
      }
    },
    [matchId, mergeBall]
  );

  const appendChatMessage = useCallback((msg) => {
    if (!msg?.id) return;
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) return prev;
      return [...prev.slice(-99), msg];
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let attempt = 0;
    let isFirstConnect = true;

    async function bootRest() {
      await Promise.all([
        refreshMatchDetail(),
        refreshLeaderboard("all"),
        refreshChat(),
        refreshAiStatus(),
      ]);
      if (mountedRef.current) setInitialLoading(false);
    }
    bootRest();

    function connect() {
      if (!mountedRef.current) return;
      if (!navigator.onLine) {
        setConnectionState("offline");
        return;
      }

      isLiveRef.current = false;
      if (!offlineCacheActiveRef.current) {
        setConnectionState(isFirstConnect ? "connecting" : "reconnecting");
      }

      // Fresh online load with NO cached snapshot omits `since` so server sends snapshot + last 24 balls;
      // reconnect (or returning online from a cached offline reload) sends `highestSeqRef.current`
      // so every missed ball is replayed in exact order before live events.
      const sinceParam =
        isFirstConnect && highestSeqRef.current === 0 ? null : highestSeqRef.current;
      isFirstConnect = false;

      const ws = new WebSocket(buildWsUrl(matchId, sinceParam));
      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current) {
          ws.close();
          return;
        }
        attempt = 0;
        setReconnectAttempt(0);
        if (!offlineCacheActiveRef.current) {
          setConnectionState("syncing");
        }
      };

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }

        if (msg.type === "snapshot" && msg.match) {
          setMatch((prev) => {
            if (!prev) return msg.match;
            if (msg.match.cycle < prev.cycle) return prev;
            if (msg.match.cycle === prev.cycle && msg.match.lastSeq < prev.lastSeq) return prev;
            return msg.match;
          });
          return;
        }

        if (msg.type === "ball") {
          // Detect unexpected gap while LIVE -> trigger REST catch-up
          if (isLiveRef.current && msg.seq > highestSeqRef.current + 1) {
            backfillGap(highestSeqRef.current);
          }
          mergeBall(msg);
          return;
        }

        if (msg.type === "sync_complete") {
          isLiveRef.current = true;
          consecutiveWsFailuresRef.current = 0;
          offlineCacheActiveRef.current = false;
          if (Number.isInteger(msg.lastSeq) && msg.lastSeq > highestSeqRef.current) {
            highestSeqRef.current = msg.lastSeq;
            saveLastSeq(matchId, msg.lastSeq);
          }
          setLastSyncedSeq(highestSeqRef.current);
          setLastSyncedAt(new Date().toISOString());
          setIsUsingCachedScorecard(false);
          setConnectionState("live");
          refreshMatchDetail();
          refreshLeaderboard("all");
          refreshChat();
          refreshAiStatus();
          return;
        }

        if (msg.type === "commentary") {
          patchCommentary(msg);
          return;
        }

        if (msg.type === "ai_status") {
          setAiStatus({
            provider: msg.provider || "disabled",
            configured: Boolean(msg.configured),
            circuitOpen: Boolean(msg.circuitOpen),
          });
          return;
        }

        if (msg.type === "match_sync" && msg.match) {
          // Sequence-aware lockstep update for hero scoreboard + detailed scorecard (zero REST polling!)
          const incomingSeq = Number.isInteger(msg.seq) ? msg.seq : msg.match.lastSeq ?? 0;
          const incomingCycle = msg.cycle ?? msg.match.cycle ?? 1;
          let updatedMatch = latestMatchRef.current;
          if (
            !updatedMatch ||
            incomingCycle > updatedMatch.cycle ||
            (incomingCycle === updatedMatch.cycle && incomingSeq >= (updatedMatch.lastSeq ?? 0))
          ) {
            updatedMatch = msg.match;
            latestMatchRef.current = msg.match;
            setMatch(msg.match);
          }
          const updatedScorecard =
            Array.isArray(msg.scorecard) && incomingSeq >= highestSeqRef.current
              ? msg.scorecard
              : latestScorecardRef.current;
          if (Array.isArray(msg.scorecard) && incomingSeq >= highestSeqRef.current) {
            latestScorecardRef.current = msg.scorecard;
            setScorecard(msg.scorecard);
          }
          if (incomingSeq > highestSeqRef.current) {
            highestSeqRef.current = incomingSeq;
            saveLastSeq(matchId, incomingSeq);
            setLastSyncedSeq(incomingSeq);
          }
          setIsUsingCachedScorecard(false);
          persistPublicSnapshot(
            updatedMatch,
            updatedScorecard,
            latestSummariesRef.current,
            highestSeqRef.current
          );
          return;
        }

        if (msg.type === "chat" && msg.message) {
          appendChatMessage(msg.message);
          return;
        }

        if (msg.type === "leaderboard" && Array.isArray(msg.leaderboard)) {
          setLeaderboard(msg.leaderboard);
          return;
        }

        if (msg.type === "innings_summary" && msg.summary) {
          setInningsSummaries((prev) => {
            const filtered = prev.filter(
              (s) => !(s.cycle === msg.summary.cycle && s.innings === msg.summary.innings)
            );
            return [...filtered, msg.summary].sort((a, b) => a.innings - b.innings);
          });
          return;
        }

        if (msg.type === "match_state" && msg.match) {
          setMatch((prev) => {
            if (prev && msg.match.cycle > prev.cycle) {
              setInningsSummaries([]);
            }
            return msg.match;
          });
          refreshMatchDetail();
          return;
        }

        if (msg.type === "error") {
          setLoadError(msg.message || "Real-time stream error.");
        }
      };

      ws.onerror = () => {
        if (mountedRef.current && navigator.onLine && !offlineCacheActiveRef.current) {
          setConnectionState("reconnecting");
        }
      };

      ws.onclose = () => {
        if (!mountedRef.current) return;
        isLiveRef.current = false;
        if (!navigator.onLine) {
          offlineCacheActiveRef.current = true;
          setConnectionState("offline");
          return;
        }
        consecutiveWsFailuresRef.current += 1;
        attempt += 1;
        setReconnectAttempt(attempt);
        if (consecutiveWsFailuresRef.current >= 2) {
          offlineCacheActiveRef.current = true;
          if (latestMatchRef.current) setIsUsingCachedScorecard(true);
          setConnectionState("offline");
        } else if (!offlineCacheActiveRef.current) {
          setConnectionState("reconnecting");
        }
        const exp = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * Math.pow(2, attempt - 1));
        const jitter = Math.floor(Math.random() * 400);
        reconnectTimerRef.current = setTimeout(connect, exp + jitter);
      };
    }

    connect();

    const handleOffline = () => {
      isLiveRef.current = false;
      offlineCacheActiveRef.current = true;
      setConnectionState("offline");
      if (latestMatchRef.current) setIsUsingCachedScorecard(true);
      wsRef.current?.close();
    };
    const handleOnline = () => {
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      attempt = 0;
      consecutiveWsFailuresRef.current = 0;
      refreshLeaderboard("all");
      refreshChat();
      refreshAiStatus();
      connect();
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);

    const aiStatusPoll = setInterval(() => {
      if (mountedRef.current && navigator.onLine) {
        refreshAiStatus();
      }
    }, 15_000);

    return () => {
      mountedRef.current = false;
      clearInterval(aiStatusPoll);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
      wsRef.current?.close();
    };
  }, [matchId, mergeBall, patchCommentary, appendChatMessage, backfillGap, persistPublicSnapshot, refreshMatchDetail, refreshLeaderboard, refreshChat, refreshAiStatus]);

  return {
    match,
    scorecard,
    balls,
    chatMessages,
    leaderboard,
    inningsSummaries,
    connectionState,
    reconnectAttempt,
    initialLoading,
    loadError,
    lastSeq: lastSyncedSeq,
    lastSyncedAt,
    isOffline: connectionState === "offline" || isUsingCachedScorecard,
    isUsingCachedScorecard,
    freshEventSeq,
    aiStatus,
    scoreAnnouncement,
    wicketAnnouncement,
    manualCatchUp: () => backfillGap(highestSeqRef.current),
    refreshMatchDetail,
    refreshLeaderboard,
    appendChatMessage,
  };
}
