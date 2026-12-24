process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcrypt";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { getEnvConfig } from "../src/config/env.js";
import { connectDB, disconnectDB, supportsTransactions } from "../src/db/connection.js";
import { Ball } from "../src/models/Ball.js";
import { LeaderboardEntry } from "../src/models/LeaderboardEntry.js";
import { Match } from "../src/models/Match.js";
import { Prediction } from "../src/models/Prediction.js";
import { User } from "../src/models/User.js";
import { scoreOverPredictions } from "../src/services/predictionService.js";
import { MatchScheduler } from "../src/sim/scheduler.js";

describe("Phase 2 & 4 — Matches, Simulator, Replay API, Predictions & Leaderboard (Replica Set ACID)", () => {
  let replSet;
  let server;
  let baseUrl;
  let scheduler;
  let fanToken;
  let fan2Token;
  let fanUserId;
  let adminToken;
  let config;

  before(async () => {
    config = getEnvConfig();
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDB(replSet.getUri());
    assert.equal(supportsTransactions(), true, "Tests must run with real replica-set transactions");

    await Promise.all([
      User.init(),
      Match.init(),
      Ball.init(),
      Prediction.init(),
      LeaderboardEntry.init(),
    ]);

    scheduler = new MatchScheduler({ matchId: "demo", intervalMs: 2900, rng: () => 0.4 });
    await scheduler.ensureMatchExists("demo");

    const app = createApp({ scheduler });
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Match.deleteMany({}),
      Ball.deleteMany({}),
      Prediction.deleteMany({}),
      LeaderboardEntry.deleteMany({}),
    ]);
    await scheduler.ensureMatchExists("demo");

    const fan1Res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "fan1@test.com", password: "Password123!", name: "Fan One" }),
    });
    const fan1Body = await fan1Res.json();
    fanToken = fan1Body.token;
    fanUserId = fan1Body.user.id;

    const fan2Res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "fan2@test.com", password: "Password123!", name: "Fan Two" }),
    });
    fan2Token = (await fan2Res.json()).token;

    const adminHash = await bcrypt.hash("AdminPass12345!", config.bcryptRounds);
    await User.create({
      email: "admin@test.com",
      passwordHash: adminHash,
      name: "Admin",
      role: "admin",
    });
    const adminLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@test.com", password: "AdminPass12345!" }),
    });
    adminToken = (await adminLogin.json()).token;
  });

  after(async () => {
    if (scheduler) await scheduler.stop();
    if (server) await new Promise((resolve) => server.close(resolve));
    await disconnectDB();
    if (replSet) await replSet.stop();
  });

  it("Ball schema has NO TTL index (preserves full replay contract)", async () => {
    const indexes = await Ball.collection.indexes();
    const hasTtl = indexes.some((idx) => idx.expireAfterSeconds !== undefined);
    assert.equal(hasTtl, false);
    const hasUniqueSeq = indexes.some(
      (idx) => idx.unique === true && idx.key.m === 1 && idx.key.s === 1
    );
    assert.equal(hasUniqueSeq, true);
  });

  it("GET /api/matches and GET /api/matches/:id return accurate demo state and scorecard", async () => {
    const listRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(listRes.status, 200);
    const { matches } = await listRes.json();
    assert.equal(matches.length, 1);
    assert.equal(matches[0].id, "demo");
    assert.equal(matches[0].status, "live");
    assert.equal(matches[0].nextPredictableOver, 1);

    const detailRes = await fetch(`${baseUrl}/api/matches/demo`);
    assert.equal(detailRes.status, 200);
    const detail = await detailRes.json();
    assert.equal(detail.match.id, "demo");
    assert.equal(detail.scorecard.length, 1);

    const missingRes = await fetch(`${baseUrl}/api/matches/unknown-id`);
    assert.equal(missingRes.status, 404);
  });

  it("Enforces admin-only RBAC on real POST /api/matches/demo/simulate", async () => {
    const unauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: "POST" });
    assert.equal(unauth.status, 401);

    const fanRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanRes.status, 403);

    const adminRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${adminToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    assert.equal(adminRes.status, 200);
    const body = await adminRes.json();
    assert.equal(body.ball.type, "ball");
    assert.equal(body.ball.seq, 1);
  });

  it("Concurrent simulate calls produce strictly increasing, duplicate-free seq numbers", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${baseUrl}/api/matches/demo/simulate`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${adminToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({}),
        }).then((r) => r.json())
      )
    );
    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    assert.deepEqual(seqs, [1, 2, 3, 4, 5]);

    const replayRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=2`);
    assert.equal(replayRes.status, 200);
    const replay = await replayRes.json();
    assert.deepEqual(
      replay.balls.map((b) => b.seq),
      [3, 4, 5]
    );
    assert.equal(replay.hasMore, false);

    // Pagination check
    const paged = await fetch(`${baseUrl}/api/matches/demo/balls?since=0&limit=2`).then((r) =>
      r.json()
    );
    assert.deepEqual(
      paged.balls.map((b) => b.seq),
      [1, 2]
    );
    assert.equal(paged.hasMore, true);
    assert.equal(paged.nextSince, 2);

    // Invalid since rejected
    const badSince = await fetch(`${baseUrl}/api/matches/demo/balls?since=-5`);
    assert.equal(badSince.status, 400);
  });

  it("Preserves sequence numbers across match cycle restarts", async () => {
    await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ count: 3 }),
    });

    const restartRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "restart" }),
    });
    assert.equal(restartRes.status, 200);
    const restartBody = await restartRes.json();
    assert.equal(restartBody.match.cycle, 2);
    assert.equal(restartBody.match.lastSeq, 3);

    const nextBallRes = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const nextBall = (await nextBallRes.json()).ball;
    assert.equal(nextBall.cycle, 2);
    assert.equal(nextBall.seq, 4);
  });

  it("Enforces unique predictions under concurrency, locks on ball 1, scores idempotently, and supports new cycles", async () => {
    // Concurrent double-submit by same user for innings 1, over 1 -> exactly one 201 and one 409!
    const doubleSubmit = await Promise.all([
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fanToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
      }),
      fetch(`${baseUrl}/api/matches/demo/predictions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${fanToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ innings: 1, over: 1, bucket: "11+" }),
      }),
    ]);
    const statuses = doubleSubmit.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 409]);

    // Fan 2 predicts 0-5 (will be adjacent to 6-10 -> 3 pts!)
    const f2Pred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fan2Token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
    });
    assert.equal(f2Pred.status, 201);

    // Bowl ball 1 (even a wide!) -> locks over 1 immediately
    await scheduler.stepMatch("demo", {
      ignorePause: true,
      forcedOutcome: { eventCode: "WD", extraType: "wide", extraRuns: 1, runsOffBat: 0, isLegal: false, isWicket: false },
    });

    // Late submission for over 1 must return 409 OVER_LOCKED
    const latePred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fanToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
    });
    assert.equal(latePred.status, 409);

    // Confirm prediction docs in DB are locked
    const lockedCount = await Prediction.countDocuments({
      matchId: "demo",
      cycle: 1,
      innings: 1,
      over: 1,
      status: "locked",
    });
    assert.equal(lockedCount, 2);

    // Bowl 6 legal singles -> total runs in over 1 = 1 (wide) + 6 (singles) = 7 -> bucket "6-10"
    for (let i = 0; i < 6; i += 1) {
      await scheduler.stepMatch("demo", {
        ignorePause: true,
        forcedOutcome: { eventCode: "1", runsOffBat: 1, extraRuns: 0, isLegal: true, isWicket: false },
      });
    }

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`);
    assert.equal(lbRes.status, 200);
    const { leaderboard } = await lbRes.json();
    assert.equal(leaderboard.length, 2);

    const fan1PredDoc = await Prediction.findOne({ matchId: "demo", cycle: 1, userId: fanUserId, over: 1 }).lean();
    assert.equal(fan1PredDoc.status, "scored");
    assert.equal(fan1PredDoc.actualRuns, 7);
    assert.equal(fan1PredDoc.actualBucket, "6-10");

    const pointsBeforeRetry = leaderboard.map((e) => ({ name: e.name, points: e.points }));

    // Idempotency check: re-scoring over 1 MUST award 0 additional points!
    const rescored = await scoreOverPredictions({
      matchId: "demo",
      cycle: 1,
      innings: 1,
      over: 1,
      actualRuns: 7,
    });
    assert.equal(rescored, 0);

    const lbAfterRetry = await fetch(`${baseUrl}/api/matches/demo/leaderboard`).then((r) => r.json());
    assert.deepEqual(
      lbAfterRetry.leaderboard.map((e) => ({ name: e.name, points: e.points })),
      pointsBeforeRetry
    );

    // Match cycle transition: restarting allows fan 1 to predict over 1 again in cycle 2!
    await scheduler.restartCycle("demo");
    const cycle2Pred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fanToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
    });
    assert.equal(cycle2Pred.status, 201);
    const cycle2Body = await cycle2Pred.json();
    assert.equal(cycle2Body.prediction.cycle, 2);
  });

  it("Crash recovery reconciliation scores stranded open predictions on restart", async () => {
    // Seed 6 legal balls (12 runs total -> bucket "11+") directly in over 1
    for (let i = 0; i < 6; i += 1) {
      await scheduler.stepMatch("demo", {
        ignorePause: true,
        forcedOutcome: { eventCode: "2", runsOffBat: 2, extraRuns: 0, isLegal: true, isWicket: false },
      });
    }

    // Simulate a hard crash that left an open prediction unscored in over 1
    await Prediction.create({
      matchId: "demo",
      cycle: 1,
      userId: fanUserId,
      userName: "Fan One",
      innings: 1,
      over: 1,
      bucket: "11+",
      status: "open",
    });

    const restartedScheduler = new MatchScheduler({ matchId: "demo" });
    const summary = await restartedScheduler.recoverAndReconcile("demo");
    assert.equal(summary.reconciledScored, 1);
    assert.equal(summary.lastSeq, 6);

    const { leaderboard } = await fetch(`${baseUrl}/api/matches/demo/leaderboard`).then((r) => r.json());
    assert.equal(leaderboard[0].points, 10);
  });
});
