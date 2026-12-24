process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { WebSocket } from "ws";
import { CommentaryWorker } from "../src/ai/commentary.js";
import { QuotaGuard } from "../src/ai/quotaGuard.js";
import { createApp } from "../src/app.js";
import { connectDB, disconnectDB } from "../src/db/connection.js";
import { AiQuotaState } from "../src/models/AiQuotaState.js";
import { Ball } from "../src/models/Ball.js";
import { Match } from "../src/models/Match.js";
import { MatchScheduler } from "../src/sim/scheduler.js";
import { attachWsHub } from "../src/ws/hub.js";
import { buildScorecard, serializeMatchSummary } from "../src/ws/protocol.js";
import { createRedisBridge } from "../src/ws/redisBridge.js";

/**
 * In-process mock Redis Pub/Sub broker for automated unit/integration testing ONLY.
 * Real two-process testing against a live Redis service uses `src/scripts/verifyRedisCluster.js`.
 */
function createMockRedisBroker() {
  const emitter = new EventEmitter();
  let failPublish = false;

  return {
    setFailPublish(val) {
      failPublish = val;
    },
    clientFactory(role) {
      const listeners = new Set();
      return {
        async publish(channel, msg) {
          if (failPublish) throw new Error("Mock Redis disconnected");
          setImmediate(() => emitter.emit("msg", channel, msg));
          return 1;
        },
        on(ev, fn) {
          if (ev === "pmessage") {
            const wrapped = (ch, msg) => fn("krikbuzz:match:*", ch, msg);
            listeners.add(wrapped);
            emitter.on("msg", wrapped);
          }
        },
        off() {},
        async psubscribe() {
          return 1;
        },
        async punsubscribe() {
          for (const fn of listeners) emitter.off("msg", fn);
          listeners.clear();
          return 1;
        },
        async quit() {
          for (const fn of listeners) emitter.off("msg", fn);
          listeners.clear();
        },
      };
    },
  };
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    ws.on("message", (raw) => messages.push(JSON.parse(raw.toString())));
    ws.once("open", () => resolve({ ws, messages }));
    ws.once("error", reject);
  });
}

function waitFor(client, predicate, timeoutMs = 4000) {
  if (client.messages.some(predicate)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.ws.off("message", onMsg);
      reject(new Error("Timed out waiting for WS event"));
    }, timeoutMs);
    const onMsg = () => {
      if (client.messages.some(predicate)) {
        clearTimeout(timer);
        client.ws.off("message", onMsg);
        resolve();
      }
    };
    client.ws.on("message", onMsg);
  });
}

describe("Phase 13 — G1 Redis Pub/Sub Multi-Instance Hub [mock Redis broker]", () => {
  let replSet;
  let broker;
  let serverA;
  let serverB;
  let hubA;
  let hubB;
  let bridgeA;
  let bridgeB;
  let schedA;
  let schedB;
  let wsUrlA;
  let wsUrlB;

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDB(replSet.getUri());
    await Promise.all([Match.init(), Ball.init(), AiQuotaState.init()]);

    broker = createMockRedisBroker();
    schedA = new MatchScheduler({ matchId: "demo", intervalMs: 2900, rng: () => 0.4 });
    schedB = new MatchScheduler({ matchId: "demo", intervalMs: 2900, rng: () => 0.4 });

    bridgeA = createRedisBridge({
      instanceId: "instance-A",
      customClientFactory: (r) => broker.clientFactory(r),
    });
    bridgeB = createRedisBridge({
      instanceId: "instance-B",
      customClientFactory: (r) => broker.clientFactory(r),
    });

    serverA = http.createServer(createApp({ scheduler: schedA, redisBridge: bridgeA }));
    serverB = http.createServer(createApp({ scheduler: schedB, redisBridge: bridgeB }));
    hubA = attachWsHub(serverA);
    hubB = attachWsHub(serverB);

    const makeRemoteHandler = (hub) => (env) => {
      if (env.kind === "ball_bundle" && env.payload) {
        if (env.payload.ball) hub.broadcastBall(env.payload.ball);
        if (env.payload.matchSync) hub.broadcastEvent(env.matchId, env.payload.matchSync);
      } else if (env.kind === "event" && env.payload) {
        hub.broadcastEvent(env.matchId, env.payload);
      }
    };

    await bridgeA.start(makeRemoteHandler(hubA));
    await bridgeB.start(makeRemoteHandler(hubB));

    schedA.setHooks({
      onBall: (ball, rawMatch) => {
        hubA.broadcastBall(ball);
        const matchSync = rawMatch
          ? {
              type: "match_sync",
              matchId: ball.matchId,
              cycle: ball.cycle,
              seq: ball.seq,
              match: serializeMatchSummary(rawMatch),
              scorecard: buildScorecard(rawMatch),
            }
          : null;
        if (matchSync) hubA.broadcastEvent(ball.matchId, matchSync);
        void bridgeA.publish(ball.matchId, "ball_bundle", { ball, matchSync });
      },
    });

    await new Promise((r) => serverA.listen(0, r));
    await new Promise((r) => serverB.listen(0, r));
    wsUrlA = `ws://127.0.0.1:${serverA.address().port}/ws`;
    wsUrlB = `ws://127.0.0.1:${serverB.address().port}/ws`;
  });

  beforeEach(async () => {
    broker.setFailPublish(false);
    await Promise.all([Match.deleteMany({}), Ball.deleteMany({}), AiQuotaState.deleteMany({})]);
    await schedA.ensureMatchExists("demo");
  });

  after(async () => {
    await schedA.stop();
    await schedB.stop();
    await bridgeA.close();
    await bridgeB.close();
    await hubA.close();
    await hubB.close();
    await new Promise((r) => serverA.close(r));
    await new Promise((r) => serverB.close(r));
    await disconnectDB();
    await replSet.stop();
  });

  it("fans out balls, match_sync, chat, commentary, leaderboard & summaries from A -> B with zero echo/dupes", async () => {
    const clientA = await openWs(`${wsUrlA}?matchId=demo`);
    const clientB = await openWs(`${wsUrlB}?matchId=demo`);
    await Promise.all([
      waitFor(clientA, (m) => m.type === "sync_complete"),
      waitFor(clientB, (m) => m.type === "sync_complete"),
    ]);

    // Instance A emits 3 balls
    for (let i = 0; i < 3; i += 1) {
      await schedA.stepMatch("demo", { ignorePause: true });
    }

    await Promise.all([
      waitFor(clientA, (m) => m.type === "ball" && m.seq === 3),
      waitFor(clientB, (m) => m.type === "ball" && m.seq === 3),
      waitFor(clientB, (m) => m.type === "match_sync" && m.seq === 3),
    ]);

    assert.deepEqual(
      clientA.messages.filter((m) => m.type === "ball").map((m) => m.seq),
      [1, 2, 3]
    );
    assert.deepEqual(
      clientB.messages.filter((m) => m.type === "ball").map((m) => m.seq),
      [1, 2, 3]
    );

    // Cross-instance events: commentary, chat, leaderboard, innings_summary
    const events = [
      { type: "commentary", matchId: "demo", seq: 1, commentary: "Crisp shot.", commentaryStatus: "ready", commentarySource: "ai" },
      { type: "chat", matchId: "demo", message: { id: "c1", text: "Go Royals!" } },
      { type: "leaderboard", matchId: "demo", leaderboard: [{ rank: 1, name: "Fan", points: 10 }] },
      { type: "innings_summary", matchId: "demo", summary: { innings: 1, highlights: ["a", "b", "c"] } },
    ];
    for (const ev of events) {
      hubA.broadcastEvent("demo", ev);
      await bridgeA.publish("demo", "event", ev);
    }

    for (const ev of events) {
      await waitFor(clientB, (m) => m.type === ev.type);
    }

    // Reconnecting client on Instance B replays missed balls emitted by A in exact order
    const reconnectingB = await openWs(`${wsUrlB}?matchId=demo&since=1`);
    await waitFor(reconnectingB, (m) => m.type === "sync_complete");
    assert.deepEqual(
      reconnectingB.messages.filter((m) => m.type === "ball").map((m) => m.seq),
      [2, 3]
    );

    clientA.ws.close();
    clientB.ws.close();
    reconnectingB.ws.close();
  });

  it("enforces exclusive simulator leadership across 2 instances and clean failover", async () => {
    const aWon = await schedA.acquireLease("demo");
    const bWon = await schedB.acquireLease("demo");
    assert.equal(aWon, true);
    assert.equal(bWon, false);
    assert.equal(schedA.isLeader("demo"), true);
    assert.equal(schedB.isLeader("demo"), false);

    // Instance A emits balls 1 & 2
    await schedA.stepMatch("demo", { ignorePause: true });
    await schedA.stepMatch("demo", { ignorePause: true });

    // Instance A releases lease -> B takes over cleanly continuing at seq=3!
    await schedA.releaseLease("demo");
    const bTakeover = await schedB.acquireLease("demo");
    assert.equal(bTakeover, true);
    const res3 = await schedB.stepMatch("demo", { ignorePause: true });
    assert.equal(res3.ball.seq, 3);
  });

  it("handles Redis publish failures safely without crashing local WS delivery", async () => {
    const clientA = await openWs(`${wsUrlA}?matchId=demo`);
    await waitFor(clientA, (m) => m.type === "sync_complete");

    broker.setFailPublish(true);
    await schedA.stepMatch("demo", { ignorePause: true });
    await waitFor(clientA, (m) => m.type === "ball" && m.seq === 1);
    assert.ok(bridgeA.getStatus().errors >= 1);
    clientA.ws.close();
  });

  it("enforces cross-instance atomic daily AI quota limits across 2 QuotaGuard instances", async () => {
    const qgA = new QuotaGuard({ "shared-m": { rpm: 10, tpm: 10_000, rpd: 3, reserveForP1: 1 } });
    const qgB = new QuotaGuard({ "shared-m": { rpm: 10, tpm: 10_000, rpd: 3, reserveForP1: 1 } });

    // P3 cap is 2 (3 - reserve 1) shared across BOTH instances!
    const r1 = await qgA.tryAcquireDistributedSlot("shared-m", { priority: "p3" });
    const r2 = await qgB.tryAcquireDistributedSlot("shared-m", { priority: "p3" });
    const r3 = await qgA.tryAcquireDistributedSlot("shared-m", { priority: "p3" });
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, false);
    assert.equal(r3.reason, "rpd_reserved_for_p1");

    // P1 can still acquire the 3rd reserved slot!
    const r4 = await qgB.tryAcquireDistributedSlot("shared-m", { priority: "p1" });
    assert.equal(r4.ok, true);
  });

  it("claims pending commentary recovery jobs exclusively across 2 workers (zero dupes)", async () => {
    for (let i = 0; i < 6; i += 1) {
      await schedA.stepMatch("demo", { ignorePause: true });
    }
    const wA = new CommentaryWorker({ aiAdapter: { isConfigured: false }, ownerId: "worker-A", leaseMs: 60_000 });
    const wB = new CommentaryWorker({ aiAdapter: { isConfigured: false }, ownerId: "worker-B", leaseMs: 60_000 });

    const [claimedA, claimedB] = await Promise.all([
      wA.recoverPending("demo", 10),
      wB.recoverPending("demo", 10),
    ]);
    assert.equal(claimedA + claimedB, 6);

    const keysA = new Set([...wA._pending.keys()]);
    const keysB = new Set([...wB._pending.keys()]);
    for (const k of keysA) {
      assert.equal(keysB.has(k), false, `Duplicate commentary claim for ${k}`);
    }

    // Immediate third call claims 0 while leases are active
    const wC = new CommentaryWorker({ aiAdapter: { isConfigured: false }, ownerId: "worker-C", leaseMs: 60_000 });
    assert.equal(await wC.recoverPending("demo", 10), 0);

    // Expired lease is reclaimed cleanly
    await Ball.updateOne({ m: "demo", s: 1 }, { $set: { ce: new Date(Date.now() - 1000) } });
    assert.equal(await wC.recoverPending("demo", 10), 1);

    wA.stop();
    wB.stop();
    wC.stop();
  });
});
