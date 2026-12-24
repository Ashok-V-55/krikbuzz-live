process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import http from "node:http";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import { connectDB, disconnectDB } from "../src/db/connection.js";
import { Ball } from "../src/models/Ball.js";
import { LeaderboardEntry } from "../src/models/LeaderboardEntry.js";
import { Match } from "../src/models/Match.js";
import { Prediction } from "../src/models/Prediction.js";
import { User } from "../src/models/User.js";
import { MatchScheduler } from "../src/sim/scheduler.js";
import { attachWsHub } from "../src/ws/hub.js";

function openClient(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const messages = [];
    const receivedAt = new Map();

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      messages.push(msg);
      if (msg.type === "ball") {
        receivedAt.set(msg.seq, performance.now());
      }
    });
    ws.once("open", () => resolve({ ws, messages, receivedAt }));
    ws.once("error", reject);
  });
}

function waitForEvent(client, predicate, timeoutMs = 5000) {
  if (client.messages.some(predicate)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.ws.off("message", onMsg);
      reject(new Error("Timed out waiting for WebSocket event"));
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

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

describe("Phase 3 — Native WebSocket Hub, 50-Client Fan-Out & Race-Safe Replay", () => {
  let replSet;
  let server;
  let wsHub;
  let scheduler;
  let baseHttpUrl;
  let baseWsUrl;
  let beforeReplayHook = null;

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDB(replSet.getUri());
    await Promise.all([
      User.init(),
      Match.init(),
      Ball.init(),
      Prediction.init(),
      LeaderboardEntry.init(),
    ]);

    scheduler = new MatchScheduler({ matchId: "demo", intervalMs: 2900, rng: () => 0.35 });
    const app = createApp({ scheduler });
    server = http.createServer(app);
    wsHub = attachWsHub(server, {
      onBeforeReplayQuery: async (client) => {
        if (beforeReplayHook) await beforeReplayHook(client);
      },
    });

    scheduler.setHooks({
      onBall: (ball) => wsHub.broadcastBall(ball),
      onMatchState: (event) => wsHub.broadcastEvent(event.matchId, event),
      onLeaderboard: ({ matchId, leaderboard }) =>
        wsHub.broadcastEvent(matchId, { type: "leaderboard", matchId, leaderboard }),
    });

    await new Promise((resolve) => server.listen(0, resolve));
    const { port } = server.address();
    baseHttpUrl = `http://127.0.0.1:${port}`;
    baseWsUrl = `ws://127.0.0.1:${port}/ws`;
  });

  beforeEach(async () => {
    beforeReplayHook = null;
    await Promise.all([
      User.deleteMany({}),
      Match.deleteMany({}),
      Ball.deleteMany({}),
      Prediction.deleteMany({}),
      LeaderboardEntry.deleteMany({}),
    ]);
    await scheduler.ensureMatchExists("demo");
  });

  after(async () => {
    if (scheduler) await scheduler.stop();
    if (wsHub) await wsHub.close();
    if (server) await new Promise((resolve) => server.close(resolve));
    await disconnectDB();
    if (replSet) await replSet.stop();
  });

  it("Rejects invalid since parameter and unknown matchId cleanly", async () => {
    const badSince = await openClient(`${baseWsUrl}?matchId=demo&since=abc`);
    await waitForEvent(badSince, (m) => m.type === "error" && m.code === "INVALID_SINCE");
    badSince.ws.close();

    const unknownMatch = await openClient(`${baseWsUrl}?matchId=nope&since=0`);
    await waitForEvent(unknownMatch, (m) => m.type === "error" && m.code === "MATCH_NOT_FOUND");
    unknownMatch.ws.close();
  });

  it("Delivers 5 live balls to 50 simultaneous WS clients in order with <1s latency", async () => {
    const CLIENT_COUNT = 50;
    const BALL_COUNT = 5;

    const clients = await Promise.all(
      Array.from({ length: CLIENT_COUNT }, () => openClient(`${baseWsUrl}?matchId=demo&since=0`))
    );
    await Promise.all(clients.map((c) => waitForEvent(c, (m) => m.type === "sync_complete")));
    assert.equal(wsHub.getClientCount("demo"), CLIENT_COUNT);

    const latencies = [];

    for (let s = 1; s <= BALL_COUNT; s += 1) {
      const start = performance.now();
      await scheduler.stepMatch("demo", { ignorePause: true });
      await Promise.all(
        clients.map((c) => waitForEvent(c, (m) => m.type === "ball" && m.seq === s))
      );
      for (const c of clients) {
        latencies.push(c.receivedAt.get(s) - start);
      }
    }

    for (const c of clients) {
      const seqs = c.messages.filter((m) => m.type === "ball").map((m) => m.seq);
      assert.deepEqual(seqs, [1, 2, 3, 4, 5]);
      c.ws.close();
    }

    const p50 = percentile(latencies, 50);
    const p95 = percentile(latencies, 95);
    const max = Math.max(...latencies);
    console.log(
      `[ws-50-client-bench] clients=${CLIENT_COUNT} deliveries=${BALL_COUNT} samples=${latencies.length} p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms max=${max.toFixed(2)}ms`
    );
    assert.ok(max < 1000, `Expected max latency < 1000ms, got ${max.toFixed(2)}ms`);
  });

  it("Replays missed balls and concurrent live balls in strict order with zero loss or duplicates", async () => {
    // Seed balls 1..10
    for (let i = 0; i < 10; i += 1) {
      await scheduler.stepMatch("demo", { ignorePause: true });
    }

    // Inject balls 11, 12, 13 RIGHT while the reconnecting client is in SYNCING state!
    let injected = false;
    beforeReplayHook = async () => {
      if (injected) return;
      injected = true;
      await scheduler.stepMatch("demo", { ignorePause: true }); // seq 11
      await scheduler.stepMatch("demo", { ignorePause: true }); // seq 12
      await scheduler.stepMatch("demo", { ignorePause: true }); // seq 13
    };

    const reconnecting = await openClient(`${baseWsUrl}?matchId=demo&since=4`);
    await waitForEvent(reconnecting, (m) => m.type === "sync_complete");

    // Disable hook and send live ball 14
    beforeReplayHook = null;
    await scheduler.stepMatch("demo", { ignorePause: true }); // seq 14
    await waitForEvent(reconnecting, (m) => m.type === "ball" && m.seq === 14);

    const receivedSeqs = reconnecting.messages.filter((m) => m.type === "ball").map((m) => m.seq);
    assert.deepEqual(receivedSeqs, [5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    reconnecting.ws.close();
  });

  it("Replays seamlessly across a match cycle boundary without resetting seq", async () => {
    for (let i = 0; i < 3; i += 1) {
      await scheduler.stepMatch("demo", { ignorePause: true });
    }
    await scheduler.restartCycle("demo");
    for (let i = 0; i < 2; i += 1) {
      await scheduler.stepMatch("demo", { ignorePause: true });
    }

    const client = await openClient(`${baseWsUrl}?matchId=demo&since=1`);
    await waitForEvent(client, (m) => m.type === "sync_complete");

    const balls = client.messages.filter((m) => m.type === "ball");
    assert.deepEqual(
      balls.map((b) => ({ seq: b.seq, cycle: b.cycle })),
      [
        { seq: 2, cycle: 1 },
        { seq: 3, cycle: 1 },
        { seq: 4, cycle: 2 },
        { seq: 5, cycle: 2 },
      ]
    );
    client.ws.close();
  });

  it("Broadcasts live leaderboard updates over WS when an over completes", async () => {
    const signup = await fetch(`${baseHttpUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "lb@test.com", password: "Password123!", name: "LB Fan" }),
    }).then((r) => r.json());

    await fetch(`${baseHttpUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${signup.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
    });

    const client = await openClient(`${baseWsUrl}?matchId=demo`);
    await waitForEvent(client, (m) => m.type === "sync_complete");

    // Bowl 6 singles = 6 runs -> exact bucket "6-10" -> 10 pts
    for (let i = 0; i < 6; i += 1) {
      await scheduler.stepMatch("demo", {
        ignorePause: true,
        forcedOutcome: { eventCode: "1", runsOffBat: 1, extraRuns: 0, isLegal: true, isWicket: false },
      });
    }

    await waitForEvent(client, (m) => m.type === "leaderboard");
    const lbEvent = client.messages.find((m) => m.type === "leaderboard");
    assert.equal(lbEvent.leaderboard[0].name, "LB Fan");
    assert.equal(lbEvent.leaderboard[0].points, 10);
    client.ws.close();
  });
});
