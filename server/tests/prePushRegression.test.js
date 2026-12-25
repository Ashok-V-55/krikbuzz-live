process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CommentaryWorker } from "../src/ai/commentary.js";
import { QuotaGuard } from "../src/ai/quotaGuard.js";
import { buildDeterministicBallFallback } from "../../client/src/lib/format.js";
import { AppError } from "../src/utils/errors.js";

describe("Pre-push regression — Commentary recovery, quota math & fallback labeling", () => {
  it("computes effective live/idle batch sizes accounting for maxWaitMs timers", () => {
    // With 18,000ms window at 2,900ms/ball, up to 7 balls fit -> full batch of 6 fills cleanly
    const workerFull = new CommentaryWorker({
      aiAdapter: { isConfigured: false },
      intervalMs: 2900,
      liveBatchSize: 6,
      liveMaxWaitMs: 18_000,
      idleBatchSize: 10,
      idleMaxWaitMs: 30_000,
    });
    const projFull = workerFull.getQuotaProjection();
    assert.equal(projFull.effectiveLiveBatchSize, 6);
    assert.equal(projFull.estimatedRequestsPerDayLiveBatched, 4966);
    assert.equal(projFull.effectiveIdleBatchSize, 10);
    assert.equal(projFull.estimatedRequestsPerDayIdleBatched, 2980);

    // If maxWaitMs is only 6,000ms at 2,900ms/ball, effective batch caps at 3 (no 2x underestimate!)
    const workerShort = new CommentaryWorker({
      aiAdapter: { isConfigured: false },
      intervalMs: 2900,
      liveBatchSize: 6,
      liveMaxWaitMs: 6_000,
    });
    const projShort = workerShort.getQuotaProjection();
    assert.equal(projShort.effectiveLiveBatchSize, 3);
    assert.equal(projShort.estimatedRequestsPerDayLiveBatched, 9931);
  });

  it("keeps QuotaGuard dayCount conservative (no refund on 503/5xx) and cools down ~35s", () => {
    const qg = new QuotaGuard(
      { "test-m": { rpm: 10, tpm: 10_000, rpd: 10, reserveForP1: 2 } },
      { persistToDb: false }
    );
    qg.recordAttempt("test-m", 200);
    qg.recordAttempt("test-m", 200);
    qg.recordOutcome("test-m", { status: 503 });

    const snap = qg.getSnapshot()["test-m"];
    assert.equal(snap.rpdUsed, 2, "503 must NOT refund attempted dayCount");
    assert.equal(snap.coolingDown, true);
    assert.ok(snap.cooldownSec >= 30 && snap.cooldownSec <= 36);
  });

  it("does not trip circuit breaker or burn retries on local AI_RATE_LIMITED pacing waits", async () => {
    const statusEvents = [];
    const adapter = {
      providerName: "mock_pacer",
      isConfigured: true,
      async generateText() {
        const err = new AppError(429, "rpm_limit", "AI_RATE_LIMITED");
        err.waitMs = 5000;
        throw err;
      },
    };
    const worker = new CommentaryWorker({
      aiAdapter: adapter,
      liveBatchSize: 1,
      circuitThreshold: 2,
      onStatusChange: (e) => statusEvents.push(e),
    });

    worker.enqueue({
      matchId: "demo",
      seq: 1,
      overLabel: "0.1",
      eventCode: "1",
      runsOffBat: 1,
      batterName: "R. Verma",
      bowlerName: "L. Das",
      scoreAfter: { runs: 1, wickets: 0 },
    });

    await worker.flushOnce();
    await worker.flushOnce();
    assert.equal(worker.getStats().circuitOpen, false);
    assert.equal(worker.getStats().failed, 0);
    assert.equal(statusEvents.length, 0);
    worker.stop();
  });

  it("generates accurate non-AI deterministic fallback strictly from stored ball fields", () => {
    const wicket = buildDeterministicBallFallback({
      isWicket: true,
      wicketType: "run_out",
      batterName: "R. Verma",
      bowlerName: "L. Das",
      overLabel: "8.4",
      scoreAfter: { runs: 72, wickets: 2 },
    });
    assert.equal(wicket, "R. Verma dismissed (run out) by L. Das — 72/2 (8.4 ov).");

    const six = buildDeterministicBallFallback({
      isWicket: false,
      runsOffBat: 6,
      batterName: "K. Iyer",
      bowlerName: "R. Chawla",
      overLabel: "5.2",
      scoreAfter: { runs: 44, wickets: 1 },
    });
    assert.equal(six, "Six by K. Iyer off R. Chawla — score moves to 44/1 (5.2 ov).");

    const wide = buildDeterministicBallFallback({
      isWicket: false,
      extraType: "wide",
      totalRuns: 1,
      batterName: "A. Deshmukh",
      bowlerName: "R. Chawla",
      scoreAfter: { runs: 45, wickets: 1 },
    });
    assert.equal(wide, "Wide ball from R. Chawla; 1 extra run added (45/1).");
  });
});
