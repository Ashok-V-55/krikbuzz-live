import http from "node:http";
import { createAiAdapter } from "./ai/adapter.js";
import { CommentaryWorker } from "./ai/commentary.js";
import { generateAndPersistInningsSummary } from "./ai/summary.js";
import { createApp } from "./app.js";
import { getEnvConfig } from "./config/env.js";
import { connectDB, disconnectDB, supportsTransactions } from "./db/connection.js";
import { MatchScheduler } from "./sim/scheduler.js";
import { createPushService } from "./services/pushService.js";
import { attachWsHub } from "./ws/hub.js";
import { buildScorecard, serializeMatchSummary } from "./ws/protocol.js";
import { createRedisBridge } from "./ws/redisBridge.js";

async function start() {
  const config = getEnvConfig();

  await connectDB(config.mongoUri);
  const txSupported = supportsTransactions();
  console.log(
    `[db] Connected to MongoDB (transactions: ${txSupported ? "enabled" : "standalone"})`
  );

  if (config.isProd && !txSupported) {
    throw new Error(
      "MongoDB replica set (e.g., Atlas) with multi-document transaction support is required in production."
    );
  }

  const aiAdapter = createAiAdapter(config.ai);
  const hydratedQuotaModels = await aiAdapter.hydrateQuota();
  console.log(
    `[ai] Provider=${aiAdapter.providerName} fallback=${aiAdapter.fallbackProviderName || "none"} configured=${aiAdapter.isConfigured} mode=${config.ai.commentaryMode} hydratedQuotaDocs=${hydratedQuotaModels}`
  );

  const scheduler = new MatchScheduler({
    matchId: "demo",
    intervalMs: config.demoIntervalMs,
  });

  const recovery = await scheduler.recoverAndReconcile("demo");
  console.log(
    `[sim] Demo match ready (cycle=${recovery.cycle}, lastSeq=${recovery.lastSeq}, locked=${recovery.reconciledLocked}, scored=${recovery.reconciledScored}, voided=${recovery.reconciledVoided})`
  );

  const redisBridge = createRedisBridge({ redisUrl: config.redisUrl });
  const pushService = createPushService({
    vapid: config.vapid,
    instanceId: redisBridge.instanceId,
  });
  console.log(`[push] Wicket Web Push enabled=${pushService.enabled}`);
  let wsHub = null;

  function emitEvent(matchId, event) {
    if (wsHub) wsHub.broadcastEvent(matchId, event);
    if (redisBridge.enabled) {
      void redisBridge.publish(matchId, "event", event);
    }
  }

  const commentaryWorker = new CommentaryWorker({
    aiAdapter,
    getViewerCount: (matchId) => (wsHub ? wsHub.getClientCount(matchId) : 0),
    intervalMs: config.demoIntervalMs,
    mode: config.ai.commentaryMode,
    ownerId: redisBridge.instanceId,
    onCommentary: (event) => emitEvent(event.matchId, event),
    onStatusChange: (event) => emitEvent(event.matchId, event),
  });

  const app = createApp({
    scheduler,
    aiAdapter,
    commentaryWorker,
    redisBridge,
    pushService,
    onChatMessage: (matchId, message) => {
      emitEvent(matchId, { type: "chat", matchId, message });
    },
  });

  const server = http.createServer(app);
  wsHub = attachWsHub(server);

  if (redisBridge.enabled) {
    try {
      await redisBridge.start((envelope) => {
        if (envelope.kind === "ball_bundle" && envelope.payload) {
          if (envelope.payload.ball) {
            wsHub.broadcastBall(envelope.payload.ball);
          }
          if (envelope.payload.matchSync) {
            wsHub.broadcastEvent(envelope.matchId, envelope.payload.matchSync);
          }
        } else if (envelope.kind === "event" && envelope.payload) {
          wsHub.broadcastEvent(envelope.matchId, envelope.payload);
        }
      });
      console.log(`[redis] Pub/Sub connected (instanceId=${redisBridge.instanceId})`);
    } catch (err) {
      console.error(
        `[redis] Initial connection failed (continuing with local fan-out & auto-retry): ${err?.message || err}`
      );
    }
  } else {
    console.log("[redis] Disabled (REDIS_URL not set; running single-instance mode)");
  }

  scheduler.setHooks({
    onBall: (ball, rawMatch) => {
      // Hot path: broadcast locally immediately — NEVER wait on AI or Redis!
      wsHub.broadcastBall(ball);
      let matchSync = null;
      if (rawMatch) {
        matchSync = {
          type: "match_sync",
          matchId: ball.matchId,
          cycle: ball.cycle,
          seq: ball.seq,
          match: serializeMatchSummary(rawMatch),
          scorecard: buildScorecard(rawMatch),
        };
        wsHub.broadcastEvent(ball.matchId, matchSync);
      }

      // Single bundled PUBLISH halves Redis Pub/Sub command volume!
      if (redisBridge.enabled) {
        void redisBridge.publish(ball.matchId, "ball_bundle", { ball, matchSync });
      }

      // Slow path: ONLY the instance that emitted this ball enqueues AI commentary
      commentaryWorker.enqueue(ball);

      // Slow path (B1): non-blocking async wicket push notification (distributed idempotency)
      if (ball.isWicket && pushService.enabled) {
        void pushService.notifyWicket(ball, rawMatch).catch((err) => {
          console.error("[push] Wicket notification error:", err?.message || err);
        });
      }
    },
    onMatchState: (event) => emitEvent(event.matchId, event),
    onInningsEnded: ({ matchId, cycle, innings, match }) => {
      // G2: non-blocking async AI innings summary (3 grounded highlights)
      void generateAndPersistInningsSummary({
        matchId,
        cycle,
        innings,
        match,
        aiAdapter,
        onSummary: (id, summary) => emitEvent(id, { type: "innings_summary", matchId: id, summary }),
      }).catch((err) => {
        console.error("[ai] Innings summary error:", err?.message || err);
      });
    },
    onLeaderboard: ({ matchId, leaderboard }) => {
      emitEvent(matchId, { type: "leaderboard", matchId, leaderboard });
    },
  });

  const recoveredCommentary = await commentaryWorker.recoverPending("demo", 60);
  if (recoveredCommentary > 0) {
    console.log(`[ai] Re-enqueued ${recoveredCommentary} pending commentary jobs from DB.`);
  }

  server.listen(config.port, () => {
    console.log(`[server] Krikbuzz Live listening on http://localhost:${config.port}`);
    scheduler.start();
    console.log(`[sim] Auto-simulator started for "demo" (${config.demoIntervalMs}ms interval)`);
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    commentaryWorker.stop();
    await scheduler.stop();
    await redisBridge.close();
    await wsHub.close();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((err) => {
  console.error("[startup] Failed to start server:", err?.message || err);
  process.exit(1);
});
