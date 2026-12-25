import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { hydrateBall } from "../ws/protocol.js";
import { parseStrictJson } from "./jsonParse.js";

const COMMENTARY_SYSTEM_PROMPT = `You are a concise cricket TV commentator writing ONE crisp line of ball-by-ball commentary per delivery.
Input is a JSON array of compact delivery records (seq, ov=over, e=eventCode, rb=runsOffBat, xt=extraType, ex=extraRuns, w=isWicket, wt=wicketType, bat=batter, bowl=bowler, sc=scoreAfter "R/W").
RULES:
- Use ONLY the facts in each delivery object.
- Do NOT invent shot locations, ball speeds, stadium weather, crowd counts, or career stats.
- Keep each line 8 to 20 words, natural and energetic.
- Respond ONLY with a JSON object in this exact shape:
{"items":[{"seq":number,"line":"string"}]}
Every input seq MUST appear exactly once.`;

export function validateBatchResponse(rawText, expectedSeqs) {
  const parsed = parseStrictJson(rawText);
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : null;
  if (!items) return new Map();

  const expectedSet = new Set(expectedSeqs);
  const valid = new Map();

  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const seq = item.seq;
    const line = typeof item.line === "string" ? item.line.replace(/\s+/g, " ").trim() : "";
    if (!Number.isInteger(seq) || !expectedSet.has(seq)) continue;
    if (line.length < 4 || line.length > 220) continue;
    if (!valid.has(seq)) {
      valid.set(seq, line);
    }
  }
  return valid;
}

export class CommentaryWorker {
  constructor({
    aiAdapter,
    getViewerCount = () => 0,
    onCommentary = null,
    onStatusChange = null,
    liveBatchSize = 6,
    idleBatchSize = 10,
    liveMaxWaitMs = 18_000,
    idleMaxWaitMs = 30_000,
    maxRetries = 3,
    circuitThreshold = 5,
    circuitCooldownMs = 20_000,
    intervalMs = 2900,
    mode = "every_ball",
    ownerId = `worker-${process.pid}`,
    leaseMs = 60_000,
  } = {}) {
    this.aiAdapter = aiAdapter;
    this.getViewerCount = getViewerCount;
    this.onCommentary = onCommentary;
    this.onStatusChange = onStatusChange;
    this.liveBatchSize = liveBatchSize;
    this.idleBatchSize = idleBatchSize;
    this.liveMaxWaitMs = liveMaxWaitMs;
    this.idleMaxWaitMs = idleMaxWaitMs;
    this.maxRetries = maxRetries;
    this.circuitThreshold = circuitThreshold;
    this.circuitCooldownMs = circuitCooldownMs;
    this.intervalMs = intervalMs;
    this.mode = mode;
    this.ownerId = ownerId;
    this.leaseMs = leaseMs;

    this._pending = new Map(); // `${matchId}:${seq}` -> { ball, attempts, enqueuedAt, nextRetryAt }
    this._flushTimer = null;
    this._flushing = false;
    this._stopped = false;
    this._consecutiveFailures = 0;
    this._circuitOpenUntil = 0;
    this._wasCircuitOpen = false;

    this.stats = {
      enqueued: 0,
      batchesSent: 0,
      completed: 0,
      failed: 0,
      retries: 0,
    };
  }

  setOnCommentary(fn) {
    this.onCommentary = fn;
  }

  getQuotaProjection() {
    const safeInterval = Math.max(500, this.intervalMs);
    const ballsPerDay = Math.round(86_400_000 / safeInterval);
    const ballsPerMonth30 = ballsPerDay * 30;
    const ballsPerWindow38 = ballsPerDay * 38;
    // Account for actual maxWait timer so projection never underestimates live request volume
    const maxBallsPerLiveWindow = Math.max(1, Math.floor(this.liveMaxWaitMs / safeInterval) + 1);
    const effectiveLiveBatch = Math.min(this.liveBatchSize, maxBallsPerLiveWindow);
    const maxBallsPerIdleWindow = Math.max(1, Math.floor(this.idleMaxWaitMs / safeInterval) + 1);
    const effectiveIdleBatch = Math.min(this.idleBatchSize, maxBallsPerIdleWindow);

    const reqPerDayIdle = Math.ceil(ballsPerDay / effectiveIdleBatch);
    const reqPerDayLive = Math.ceil(ballsPerDay / effectiveLiveBatch);
    // Conservative token estimate per compact idle batch of 10 balls: ~920 input + ~240 output
    const estInputTokensPerDayIdle = reqPerDayIdle * 920;
    const estOutputTokensPerDayIdle = reqPerDayIdle * 240;
    return {
      intervalMs: this.intervalMs,
      ballsPerDay,
      configuredLiveBatchSize: this.liveBatchSize,
      effectiveLiveBatchSize: effectiveLiveBatch,
      liveMaxWaitMs: this.liveMaxWaitMs,
      configuredIdleBatchSize: this.idleBatchSize,
      effectiveIdleBatchSize: effectiveIdleBatch,
      idleMaxWaitMs: this.idleMaxWaitMs,
      estimatedRequestsPerDayIdleBatched: reqPerDayIdle,
      estimatedRequestsPerDayLiveBatched: reqPerDayLive,
      estimatedRequestsPerMonth30IdleBatched: Math.ceil(ballsPerMonth30 / effectiveIdleBatch),
      estimatedRequestsPer38DaysIdleBatched: Math.ceil(ballsPerWindow38 / effectiveIdleBatch),
      estimatedInputTokensPerDayIdle: estInputTokensPerDayIdle,
      estimatedOutputTokensPerDayIdle: estOutputTokensPerDayIdle,
      estimatedTotalTokens38DaysIdle:
        (estInputTokensPerDayIdle + estOutputTokensPerDayIdle) * 38,
      billingNote:
        "Consumer AI subscriptions do NOT include developer API credits. Verify current vendor quotas/pricing before enabling billing.",
    };
  }

  getStats() {
    return {
      mode: this.mode,
      queued: this._pending.size,
      inFlight: this._flushing,
      circuitOpen: Date.now() < this._circuitOpenUntil,
      ...this.stats,
      projection: this.getQuotaProjection(),
    };
  }

  enqueue(ballPayload) {
    if (this._stopped) return;
    if (!ballPayload || !ballPayload.matchId || !Number.isInteger(ballPayload.seq)) return;
    if (ballPayload.commentaryStatus === "ready") return;

    const key = `${ballPayload.matchId}:${ballPayload.seq}`;
    if (this._pending.has(key)) return;

    this._pending.set(key, {
      ball: {
        matchId: ballPayload.matchId,
        seq: ballPayload.seq,
        overLabel: ballPayload.overLabel,
        eventCode: ballPayload.eventCode,
        runsOffBat: ballPayload.runsOffBat,
        extraType: ballPayload.extraType,
        extraRuns: ballPayload.extraRuns,
        isWicket: ballPayload.isWicket,
        wicketType: ballPayload.wicketType,
        batterName: ballPayload.batterName,
        bowlerName: ballPayload.bowlerName,
        scoreAfter: ballPayload.scoreAfter,
      },
      attempts: 0,
      enqueuedAt: Date.now(),
      nextRetryAt: 0,
    });
    this.stats.enqueued += 1;
    this._scheduleFlush();
  }

  async recoverPending(matchId = "demo", limit = 60, { ownerId = this.ownerId, leaseMs = this.leaseMs } = {}) {
    const match = await Match.findById(matchId).lean();
    if (!match) return 0;

    const now = new Date();
    const leaseUntil = new Date(now.getTime() + Math.max(5_000, leaseMs));

    const candidates = await Ball.find({
      m: matchId,
      cs: "pending",
      $or: [{ ce: { $exists: false } }, { ce: null }, { ce: { $lte: now } }],
    })
      .sort({ s: -1 })
      .limit(limit)
      .select({ _id: 1 })
      .lean();

    const claimed = [];
    for (const candidate of candidates) {
      // Atomic lease acquisition guarantees zero duplicate commentary recovery across replicas.
      const doc = await Ball.findOneAndUpdate(
        {
          _id: candidate._id,
          cs: "pending",
          $or: [{ ce: { $exists: false } }, { ce: null }, { ce: { $lte: now } }],
        },
        {
          $set: { cl: ownerId, ce: leaseUntil },
        },
        { returnDocument: "after" }
      ).lean();
      if (doc) claimed.push(doc);
    }

    claimed.reverse();
    for (const doc of claimed) {
      this.enqueue(hydrateBall(doc, match));
    }
    return claimed.length;
  }

  _scheduleFlush() {
    if (this._stopped || this._flushing || this._pending.size === 0) return;

    const hasViewers = this._hasAnyViewer();
    const targetBatch = hasViewers ? this.liveBatchSize : this.idleBatchSize;
    const maxWait = hasViewers ? this.liveMaxWaitMs : this.idleMaxWaitMs;

    if (this._pending.size >= targetBatch) {
      if (this._flushTimer) {
        clearTimeout(this._flushTimer);
        this._flushTimer = null;
      }
      setImmediate(() => {
        this.flushOnce().catch((err) => {
          console.error("[ai] Commentary flush error:", err?.message || err);
        });
      });
      return;
    }

    if (!this._flushTimer) {
      this._flushTimer = setTimeout(() => {
        this._flushTimer = null;
        this.flushOnce().catch((err) => {
          console.error("[ai] Commentary flush error:", err?.message || err);
        });
      }, maxWait);
      this._flushTimer.unref?.();
    }
  }

  _hasAnyViewer() {
    const matchIds = new Set();
    for (const entry of this._pending.values()) matchIds.add(entry.ball.matchId);
    for (const id of matchIds) {
      if (this.getViewerCount(id) > 0) return true;
    }
    return false;
  }

  async flushOnce() {
    if (this._stopped || this._flushing || this._pending.size === 0) return;
    const now = Date.now();
    if (now < this._circuitOpenUntil) {
      this._scheduleRetryTimer(this._circuitOpenUntil - now + 100);
      return;
    }

    if (!this.aiAdapter || !this.aiAdapter.isConfigured) {
      // Honest state: do NOT pretend templates are AI commentary; keep pending until configured.
      return;
    }

    this._flushing = true;
    try {
      const ready = [];
      for (const [key, entry] of this._pending.entries()) {
        if (entry.nextRetryAt <= now) {
          ready.push([key, entry]);
        }
      }
      if (ready.length === 0) {
        let soonest = Infinity;
        for (const entry of this._pending.values()) {
          if (entry.nextRetryAt > now && entry.nextRetryAt < soonest) {
            soonest = entry.nextRetryAt;
          }
        }
        if (Number.isFinite(soonest)) {
          this._scheduleRetryTimer(Math.max(500, soonest - now + 100));
        }
        return;
      }

      const matchId = ready[0][1].ball.matchId;
      const maxBatch = this.getViewerCount(matchId) > 0 ? this.liveBatchSize : this.idleBatchSize;
      const batch = ready.filter(([, e]) => e.ball.matchId === matchId).slice(0, maxBatch);
      const expectedSeqs = batch.map(([, e]) => e.ball.seq);

      this.stats.batchesSent += 1;

      const promptPayload = batch.map(([, e]) => {
        const b = e.ball;
        const compact = {
          seq: b.seq,
          ov: b.overLabel,
          e: b.eventCode,
          rb: b.runsOffBat,
          bat: b.batterName,
          bowl: b.bowlerName,
          sc: b.scoreAfter ? `${b.scoreAfter.runs}/${b.scoreAfter.wickets}` : undefined,
        };
        if (b.extraType) {
          compact.xt = b.extraType;
          compact.ex = b.extraRuns;
        }
        if (b.isWicket) {
          compact.w = true;
          if (b.wicketType) compact.wt = b.wicketType;
        }
        return compact;
      });
      let validatedMap = new Map();
      let providerName = null;
      let modelName = null;
      let rateLimitWaitMs = 0;

      try {
        const res = await this.aiAdapter.generateText({
          purpose: "fast",
          priority: "p3",
          systemPrompt: COMMENTARY_SYSTEM_PROMPT,
          userPrompt: JSON.stringify(promptPayload),
          maxTokens: Math.min(900, 65 * batch.length + 80),
          temperature: 0.4,
          jsonMode: true,
          timeoutMs: 10_000,
        });
        providerName = res.provider;
        modelName = res.model;
        validatedMap = validateBatchResponse(res.text, expectedSeqs);
        if (validatedMap.size > 0) {
          this._consecutiveFailures = 0;
          this._setCircuitState(false);
        } else {
          this._recordFailure();
        }
      } catch (err) {
        // Local RPM/TPM pacing waits should pause briefly, NOT open a global circuit breaker
        if (err?.code === "AI_RATE_LIMITED") {
          rateLimitWaitMs = Math.max(2000, Math.min(15_000, err.waitMs || 5000));
        } else {
          this._recordFailure();
        }
      }

      for (const [key, entry] of batch) {
        if (this._stopped) break;
        const line = validatedMap.get(entry.ball.seq);
        if (line) {
          try {
            await Ball.updateOne(
              { m: entry.ball.matchId, s: entry.ball.seq },
              {
                $set: {
                  cm: line,
                  cs: "ready",
                  cp: providerName,
                  md: modelName,
                },
                $unset: {
                  cl: "",
                  ce: "",
                },
              }
            );
          } catch (err) {
            // Transient DB blip must NEVER crash the live server process; retry later.
            entry.attempts += 1;
            entry.nextRetryAt = Date.now() + 5_000;
            this.stats.retries += 1;
            console.error("[ai] Commentary DB write failed (will retry):", err?.message || err);
            continue;
          }

          this._pending.delete(key);
          this.stats.completed += 1;

          if (this.onCommentary) {
            this.onCommentary({
              type: "commentary",
              matchId: entry.ball.matchId,
              seq: entry.ball.seq,
              commentary: line,
              commentaryStatus: "ready",
              commentarySource: "ai",
              commentaryProvider: providerName,
              commentaryModel: modelName,
            });
          }
        } else if (rateLimitWaitMs > 0) {
          // Local RPM/TPM pacing wait: do NOT burn retry budget or mark ball unavailable
          entry.nextRetryAt = Date.now() + rateLimitWaitMs;
        } else {
          entry.attempts += 1;
          if (entry.attempts >= this.maxRetries) {
            this._pending.delete(key);
            this.stats.failed += 1;
            try {
              await Ball.updateOne(
                { m: entry.ball.matchId, s: entry.ball.seq, cs: "pending" },
                {
                  $set: { cs: "unavailable" },
                  $unset: { cl: "", ce: "" },
                }
              );
            } catch (err) {
              console.error("[ai] Failed to mark commentary unavailable:", err?.message || err);
            }
            if (this.onCommentary) {
              this.onCommentary({
                type: "commentary",
                matchId: entry.ball.matchId,
                seq: entry.ball.seq,
                commentary: null,
                commentaryStatus: "unavailable",
                commentarySource: null,
              });
            }
          } else {
            this.stats.retries += 1;
            const backoffMs = Math.min(24_000, 2000 * Math.pow(3, entry.attempts - 1));
            entry.nextRetryAt = Date.now() + backoffMs;
          }
        }
      }
    } finally {
      this._flushing = false;
      if (this._pending.size > 0) {
        this._scheduleFlush();
      }
    }
  }

  _setCircuitState(isOpen) {
    if (this._wasCircuitOpen === isOpen) return;
    this._wasCircuitOpen = isOpen;
    if (this.onStatusChange) {
      this.onStatusChange({
        type: "ai_status",
        matchId: "demo",
        provider: this.aiAdapter?.providerName || "disabled",
        configured: Boolean(this.aiAdapter?.isConfigured),
        circuitOpen: isOpen,
      });
    }
  }

  _recordFailure() {
    this._consecutiveFailures += 1;
    if (this._consecutiveFailures >= this.circuitThreshold) {
      this._circuitOpenUntil = Date.now() + this.circuitCooldownMs;
      this._consecutiveFailures = 0;
      this._setCircuitState(true);
    }
  }

  _scheduleRetryTimer(delayMs) {
    if (this._flushTimer) return;
    this._flushTimer = setTimeout(() => {
      this._flushTimer = null;
      this.flushOnce().catch((err) => {
        console.error("[ai] Commentary retry flush error:", err?.message || err);
      });
    }, Math.max(200, delayMs));
    this._flushTimer.unref?.();
  }

  reset() {
    if (this._flushTimer) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
    this._pending.clear();
    this._stopped = false;
  }

  stop() {
    this._stopped = true;
    if (this._flushTimer) {
      clearTimeout(this._flushTimer);
      this._flushTimer = null;
    }
    this._pending.clear();
  }
}
