process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createAiAdapter } from "../src/ai/adapter.js";
import { QuotaGuard } from "../src/ai/quotaGuard.js";
import {
  generateAndPersistInningsSummary,
  validateSummaryResponse,
} from "../src/ai/summary.js";
import { createApp } from "../src/app.js";
import { connectDB, disconnectDB } from "../src/db/connection.js";
import { AiQuotaState } from "../src/models/AiQuotaState.js";
import { InningsSummary } from "../src/models/InningsSummary.js";
import { Match } from "../src/models/Match.js";
import { applyDelivery, createInitialMatchDoc } from "../src/sim/engine.js";
import { AppError } from "../src/utils/errors.js";

describe("Phase 12 — Cross-Provider Failover, Persistent QuotaGuard & G2 Innings Summary", () => {
  let replSet;
  let server;
  let baseUrl;

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDB(replSet.getUri());
    await Promise.all([AiQuotaState.init(), InningsSummary.init(), Match.init()]);

    const app = createApp();
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(async () => {
    await Promise.all([
      AiQuotaState.deleteMany({}),
      InningsSummary.deleteMany({}),
      Match.deleteMany({}),
    ]);
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await disconnectDB();
    await replSet.stop();
  });

  it("fails over cleanly from primary to fallback provider (cross-provider mock) and merges quota snapshots", async () => {
    const primary = {
      name: "gemini",
      isConfigured: true,
      getQuotaSnapshot: () => ({ "gemma-4-26b-a4b-it": { rpdUsed: 5, coolingDown: true } }),
      async generateText() {
        const err = new AppError(503, "Primary high demand", "AI_PROVIDER_ERROR");
        err.retryable = true;
        throw err;
      },
    };
    const fallback = {
      name: "groq",
      isConfigured: true,
      getQuotaSnapshot: () => ({ "llama-3.1-8b-instant": { rpdUsed: 1, coolingDown: false } }),
      async generateText() {
        return { text: "fallback-ok", provider: "groq", model: "llama-3.1-8b-instant" };
      },
    };

    const adapter = createAiAdapter({}, { primaryProvider: primary, fallbackProvider: fallback });
    assert.equal(adapter.fallbackProviderName, "groq");
    const res = await adapter.generateText({ purpose: "fast", userPrompt: "hi" });
    assert.equal(res.provider, "groq");
    assert.equal(res.text, "fallback-ok");

    const merged = adapter.getQuotaSnapshot();
    assert.equal(merged["gemma-4-26b-a4b-it"].coolingDown, true);
    assert.equal(merged["llama-3.1-8b-instant"].rpdUsed, 1);
  });

  it("persists QuotaGuard RPD counts and active cooldowns across server restarts", async () => {
    const qg1 = new QuotaGuard({
      "mock-model": { rpm: 10, tpm: 10_000, rpd: 5, reserveForP1: 2 },
    });
    qg1.recordAttempt("mock-model", 120);
    qg1.recordAttempt("mock-model", 120);
    qg1.recordOutcome("mock-model", { status: 429, retryAfterMs: 60_000 });

    // Allow fire-and-forget DB persistence to flush
    await new Promise((r) => setTimeout(r, 120));

    // Simulate brand-new server process
    const qg2 = new QuotaGuard({
      "mock-model": { rpm: 10, tpm: 10_000, rpd: 5, reserveForP1: 2 },
    });
    const hydrated = await qg2.hydrateFromDb();
    assert.equal(hydrated, 1);

    const snap = qg2.getSnapshot()["mock-model"];
    assert.equal(snap.rpdUsed, 2);
    assert.equal(snap.coolingDown, true);
    assert.equal(qg2.canCall("mock-model", { priority: "p1" }).reason, "cooldown");
  });

  it("validates G2 innings summary strictly (exactly 3 grounded highlights, blocks hallucinations)", () => {
    const snapshot = {
      teamName: "Deccan Royals",
      runs: 150,
      wickets: 6,
      overs: "20.0",
      totalFours: 14,
      totalSixes: 6,
    };

    const tooFew = validateSummaryResponse(
      JSON.stringify({ highlights: ["Only one highlight here.", "And a second highlight."] }),
      snapshot
    );
    assert.equal(tooFew.valid, false);

    const hallucinated = validateSummaryResponse(
      JSON.stringify({
        highlights: [
          "Deccan Royals posted 150/6 across 20.0 overs.",
          "They smashed 999 runs in the final over.",
          "The innings featured 14 fours and 6 sixes.",
        ],
      }),
      snapshot
    );
    assert.equal(hallucinated.valid, false);
    assert.match(hallucinated.reason, /999/);

    const ok = validateSummaryResponse(
      JSON.stringify({
        highlights: [
          "Deccan Royals finished on 150/6 after 20.0 overs.",
          "Boundaries flowed with 14 fours and 6 sixes struck.",
          "Six wickets fell as the bowling side fought back.",
        ],
      }),
      snapshot
    );
    assert.equal(ok.valid, true);
    assert.equal(ok.highlights.length, 3);

    // G2 semantic grounding: innings 1 MUST reject premature victory claims
    const premature = validateSummaryResponse(
      JSON.stringify({
        highlights: [
          "Deccan Royals posted 150/6 in 20.0 overs, securing victory.",
          "Boundaries flowed with 14 fours and 6 sixes struck.",
          "Six wickets fell as the bowling side fought back.",
        ],
      }),
      { ...snapshot, innings: 1, isMatchFinished: false }
    );
    assert.equal(premature.valid, false);
    assert.match(premature.reason, /first-innings/i);

    // Legitimate innings-2 result wording remains allowed
    const inn2Ok = validateSummaryResponse(
      JSON.stringify({
        highlights: [
          "Deccan Royals finished on 150/6 in 20.0 overs, securing victory.",
          "Boundaries flowed with 14 fours and 6 sixes struck.",
          "Six wickets fell during the innings.",
        ],
      }),
      { ...snapshot, innings: 2, isMatchFinished: true }
    );
    assert.equal(inn2Ok.valid, true);
  });

  it("persists G2 summary in MongoDB, serves it on GET /api/matches/:id, and stays idempotent", async () => {
    let match = createInitialMatchDoc({ matchId: "demo" });
    const res = applyDelivery(match, {
      eventCode: "4",
      runsOffBat: 4,
      extraRuns: 0,
      isLegal: true,
      isWicket: false,
    });
    match = { ...match, ...res.nextMatch };
    await Match.create(match);

    let callCount = 0;
    const mockAi = {
      isConfigured: true,
      async generateText() {
        callCount += 1;
        return {
          text: JSON.stringify({
            highlights: [
              "Deccan Royals reached 4 runs in 0.1 overs.",
              "The innings featured 1 four off the bat.",
              "No wickets have fallen so far in the innings.",
            ],
          }),
          provider: "mock_provider",
          model: "mock-v1",
        };
      },
    };

    const s1 = await generateAndPersistInningsSummary({
      matchId: "demo",
      cycle: 1,
      innings: 1,
      aiAdapter: mockAi,
    });
    assert.equal(s1.status, "ready");
    assert.equal(s1.highlights.length, 3);
    assert.equal(callCount, 1);

    // Repeat call is idempotent (does NOT re-call LLM)
    const s2 = await generateAndPersistInningsSummary({
      matchId: "demo",
      cycle: 1,
      innings: 1,
      aiAdapter: mockAi,
    });
    assert.equal(s2.status, "ready");
    assert.equal(callCount, 1);

    const detail = await fetch(`${baseUrl}/api/matches/demo`).then((r) => r.json());
    assert.equal(detail.inningsSummaries.length, 1);
    assert.equal(detail.inningsSummaries[0].highlights.length, 3);
  });
});
