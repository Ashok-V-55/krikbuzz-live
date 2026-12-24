import crypto from "node:crypto";
import mongoose from "mongoose";
import { withTransaction } from "../db/withTransaction.js";
import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { Prediction } from "../models/Prediction.js";
import {
  getLeaderboard,
  lockOverPredictions,
  scoreOverPredictions,
  voidFutureOverPredictions,
} from "../services/predictionService.js";
import { hydrateBall, serializeMatchSummary } from "../ws/protocol.js";
import {
  advanceMatchPhaseIfDue,
  applyDelivery,
  createInitialMatchDoc,
  createNextCycleFields,
  DEFAULT_BREAK_MS,
  DEFAULT_INTERMISSION_MS,
  rollDeliveryOutcome,
} from "./engine.js";

const LEASE_TTL_MS = 10_000;
const ATLAS_M0_LIMIT_BYTES = 512 * 1024 * 1024;
const STORAGE_ALERT_RATIO = 0.7;

export class MatchScheduler {
  constructor({
    matchId = "demo",
    intervalMs = 2900,
    breakDurationMs = DEFAULT_BREAK_MS,
    intermissionDurationMs = DEFAULT_INTERMISSION_MS,
    rng = Math.random,
    hooks = {},
  } = {}) {
    this.matchId = matchId;
    this.intervalMs = intervalMs;
    this.breakDurationMs = breakDurationMs;
    this.intermissionDurationMs = intermissionDurationMs;
    this.rng = rng;
    this.ownerId = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
    this.hooks = {
      onBall: hooks.onBall || null,
      onMatchState: hooks.onMatchState || null,
      onLeaderboard: hooks.onLeaderboard || null,
      onInningsEnded: hooks.onInningsEnded || null,
    };

    // Per-match in-process serialization mutex (prevents timer + /simulate overlaps)
    this._locks = new Map();
    this._timer = null;
    this._running = false;
    this._storageTimer = null;
    this._leaderMap = new Map(); // matchId -> boolean
  }

  isLeader(matchId = this.matchId) {
    return Boolean(this._leaderMap.get(matchId));
  }

  setHooks(hooks = {}) {
    this.hooks = { ...this.hooks, ...hooks };
  }

  async withMatchLock(matchId, fn) {
    const prev = this._locks.get(matchId) || Promise.resolve();
    let release;
    const next = new Promise((resolve) => {
      release = resolve;
    });
    const chained = prev.then(() => next);
    this._locks.set(matchId, chained);

    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this._locks.get(matchId) === chained) {
        this._locks.delete(matchId);
      }
    }
  }

  async ensureMatchExists(matchId = this.matchId) {
    const existing = await Match.findById(matchId).lean();
    if (existing) return existing;

    const initial = createInitialMatchDoc({
      matchId,
      intervalMs: this.intervalMs,
    });

    try {
      const created = await Match.create(initial);
      return created.toObject();
    } catch (err) {
      if (err?.code === 11000) {
        return Match.findById(matchId).lean();
      }
      throw err;
    }
  }

  async acquireLease(matchId = this.matchId) {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + LEASE_TTL_MS);

    const leased = await Match.findOneAndUpdate(
      {
        _id: matchId,
        $or: [
          { "simLease.ownerId": this.ownerId },
          { "simLease.ownerId": null },
          { "simLease.expiresAt": { $lte: now } },
          { "simLease.expiresAt": null },
        ],
      },
      {
        $set: {
          "simLease.ownerId": this.ownerId,
          "simLease.expiresAt": expiresAt,
        },
      },
      { returnDocument: "after" }
    ).lean();

    const isOwner = Boolean(leased);
    this._leaderMap.set(matchId, isOwner);
    return isOwner;
  }

  async releaseLease(matchId = this.matchId) {
    this._leaderMap.set(matchId, false);
    await Match.updateOne(
      { _id: matchId, "simLease.ownerId": this.ownerId },
      { $set: { "simLease.ownerId": null, "simLease.expiresAt": null } }
    );
  }

  /**
   * Startup crash-recovery & consistency reconciliation sweep:
   * - Ensures match doc exists
   * - Advances any overdue break/intermission timer
   * - Locks open predictions whose over already has >= 1 ball
   * - Scores any open/locked predictions for completed overs (idempotently)
   * - Voids unstarted overs from ended innings
   */
  async recoverAndReconcile(matchId = this.matchId) {
    await this.ensureMatchExists(matchId);

    return this.withMatchLock(matchId, async () => {
      const match = await Match.findById(matchId).lean();
      if (!match) return null;

      // Sync appliedSeq if standalone dev ever crashed after inserting a ball doc
      const latestBall = await Ball.findOne({ m: matchId }).sort({ s: -1 }).lean();
      if (latestBall && latestBall.s > match.lastSeq) {
        await Match.updateOne(
          { _id: matchId, lastSeq: { $lt: latestBall.s } },
          { $set: { lastSeq: latestBall.s } }
        );
      }

      // Check overdue innings_break / completed transitions
      const phaseAdvance = advanceMatchPhaseIfDue(match, { now: new Date() });
      if (phaseAdvance.transitioned) {
        await Match.updateOne({ _id: matchId }, { $set: phaseAdvance.updates });
      }

      // Reconcile open/locked predictions across recorded balls (idempotent)
      const pendingPreds = await Prediction.aggregate([
        {
          $match: {
            matchId,
            status: { $in: ["open", "locked"] },
          },
        },
        {
          $group: {
            _id: { cycle: "$cycle", innings: "$innings", over: "$over" },
            statuses: { $addToSet: "$status" },
          },
        },
      ]);

      let reconciledLocked = 0;
      let reconciledScored = 0;
      let reconciledVoided = 0;

      const freshMatch = await Match.findById(matchId).lean();

      for (const group of pendingPreds) {
        const { cycle, innings, over } = group._id;
        const ballsInOver = await Ball.find({ m: matchId, c: cycle, i: innings, o: over })
          .sort({ s: 1 })
          .lean();

        const isPastCycle = cycle < freshMatch.cycle;
        const isPastInnings = cycle === freshMatch.cycle && innings < freshMatch.innings;
        const isEndedMatchInCycle =
          cycle === freshMatch.cycle && freshMatch.status === "completed";

        if (ballsInOver.length === 0) {
          if (isPastCycle || isPastInnings || isEndedMatchInCycle) {
            reconciledVoided += await voidFutureOverPredictions({
              matchId,
              cycle,
              innings,
              afterOver: over - 1,
            });
          }
          continue;
        }

        const legalBallsInOver = ballsInOver.filter((b) => b.l).length;
        const overComplete = legalBallsInOver >= 6 || isPastCycle || isPastInnings || isEndedMatchInCycle;

        if (overComplete) {
          const actualRuns = ballsInOver.reduce((sum, b) => sum + (b.rb || 0) + (b.ex || 0), 0);
          reconciledScored += await scoreOverPredictions({
            matchId,
            cycle,
            innings,
            over,
            actualRuns,
          });
        } else if (group.statuses.includes("open")) {
          reconciledLocked += await lockOverPredictions({
            matchId,
            cycle,
            innings,
            over,
          });
        }
      }

      if (reconciledScored > 0 && this.hooks.onLeaderboard) {
        const leaderboard = await getLeaderboard(matchId);
        this.hooks.onLeaderboard({ matchId, leaderboard });
      }

      return {
        matchId,
        lastSeq: freshMatch.lastSeq,
        cycle: freshMatch.cycle,
        reconciledLocked,
        reconciledScored,
        reconciledVoided,
      };
    });
  }

  /**
   * Executes one serialized simulation step (auto timer OR admin simulate).
   * Commits DB updates atomically first; emits WS events ONLY after commit.
   */
  async stepMatch(
    matchId = this.matchId,
    { forcedOutcome = null, ignorePause = false, forceAdvancePhase = false } = {}
  ) {
    await this.ensureMatchExists(matchId);

    const outcome = await this.withMatchLock(matchId, async () => {
      const now = new Date();
      let emittedBall = null;
      let emittedMatch = null;
      let emittedLeaderboard = null;
      let emittedEvents = null;
      let phaseTransition = null;

      await withTransaction(async (session) => {
        const opts = session ? { session } : {};
        const match = await Match.findById(matchId, null, opts).lean();
        if (!match) return;

        if (!ignorePause && !match.simConfig?.autoRun) {
          return;
        }

        // Advance break/intermission timer if due
        const advance = advanceMatchPhaseIfDue(match, { now, force: forceAdvancePhase });
        if (advance.transitioned) {
          const updated = await Match.findOneAndUpdate(
            { _id: matchId },
            { $set: advance.updates },
            { returnDocument: "after", ...opts }
          ).lean();
          emittedMatch = updated;
          phaseTransition = advance.type;
          return;
        }

        if (match.status !== "live") {
          return;
        }

        const currentInn = match.inningsState[match.innings - 1];
        const activeOver = Math.floor((currentInn?.legalBalls || 0) / 6) + 1;
        const deliveryOutcome =
          forcedOutcome || rollDeliveryOutcome(this.rng, { over: activeOver, innings: match.innings });

        const { nextMatch, ballData, events } = applyDelivery(match, deliveryOutcome, {
          now,
          rng: this.rng,
          breakDurationMs: this.breakDurationMs,
          intermissionDurationMs: this.intermissionDurationMs,
        });

        const updatedMatch = await Match.findOneAndUpdate(
          { _id: matchId, lastSeq: match.lastSeq },
          { $set: nextMatch },
          { returnDocument: "after", ...opts }
        ).lean();

        if (!updatedMatch) {
          throw new Error(`Concurrent sequence conflict on match "${matchId}" (lastSeq=${match.lastSeq}).`);
        }

        const [savedBall] = await Ball.create([ballData], opts);

        // Lock predictions atomically on ball 1 of over k
        if (events.startedOver) {
          await lockOverPredictions({
            matchId,
            cycle: events.startedOver.cycle,
            innings: events.startedOver.innings,
            over: events.startedOver.over,
            now,
            session,
          });
        }

        // Score predictions idempotently when over completes (or partial final over)
        let scoredCount = 0;
        if (events.completedOver) {
          scoredCount = await scoreOverPredictions({
            matchId,
            cycle: events.completedOver.cycle,
            innings: events.completedOver.innings,
            over: events.completedOver.over,
            actualRuns: events.completedOver.actualRuns,
            now,
            session,
          });
        }

        // Void future unstarted overs when an innings ends early
        if (events.inningsEnded) {
          await voidFutureOverPredictions({
            matchId,
            cycle: events.inningsEnded.cycle,
            innings: events.inningsEnded.innings,
            afterOver: events.inningsEnded.voidAfterOver,
            session,
          });
        }

        emittedBall = hydrateBall(savedBall.toObject(), updatedMatch);
        emittedMatch = updatedMatch;
        emittedEvents = { ...events, scoredCount };
      });

      // Read leaderboard cleanly AFTER transaction commit
      if (emittedEvents?.scoredCount > 0) {
        emittedLeaderboard = await getLeaderboard(matchId);
      }

      return {
        ball: emittedBall,
        match: emittedMatch ? serializeMatchSummary(emittedMatch) : null,
        rawMatch: emittedMatch,
        events: emittedEvents,
        phaseTransition,
        leaderboard: emittedLeaderboard,
      };
    });

    // Broadcast strictly AFTER DB commit
    if (outcome?.ball && this.hooks.onBall) {
      this.hooks.onBall(outcome.ball, outcome.rawMatch);
    }
    if (outcome?.phaseTransition && outcome?.match && this.hooks.onMatchState) {
      this.hooks.onMatchState({
        type: "match_state",
        matchId,
        status: outcome.match.status,
        cycle: outcome.match.cycle,
        innings: outcome.match.innings,
        resultText: outcome.match.resultText,
        target: outcome.match.target,
        match: outcome.match,
      });
    }
    if (outcome?.events?.inningsEnded && this.hooks.onInningsEnded) {
      this.hooks.onInningsEnded({
        matchId,
        ...outcome.events.inningsEnded,
        match: outcome.rawMatch,
      });
    }
    if (outcome?.leaderboard && this.hooks.onLeaderboard) {
      this.hooks.onLeaderboard({ matchId, leaderboard: outcome.leaderboard });
    }

    return outcome;
  }

  async setAutoRun(matchId = this.matchId, autoRun) {
    await this.ensureMatchExists(matchId);
    const updated = await Match.findByIdAndUpdate(
      matchId,
      { $set: { "simConfig.autoRun": Boolean(autoRun) } },
      { returnDocument: "after" }
    ).lean();
    const summary = serializeMatchSummary(updated);
    if (this.hooks.onMatchState) {
      this.hooks.onMatchState({
        type: "match_state",
        matchId,
        status: summary.status,
        cycle: summary.cycle,
        innings: summary.innings,
        simAutoRun: summary.simAutoRun,
        match: summary,
      });
    }
    return summary;
  }

  async restartCycle(matchId = this.matchId) {
    await this.ensureMatchExists(matchId);
    const summary = await this.withMatchLock(matchId, async () => {
      const updated = await withTransaction(async (session) => {
        const opts = session ? { session } : {};
        const match = await Match.findById(matchId, null, opts).lean();
        const updates = createNextCycleFields(match);
        // Void any leftover open/locked predictions from the aborted cycle
        await Prediction.updateMany(
          { matchId, cycle: match.cycle, status: { $in: ["open", "locked"] } },
          { $set: { status: "voided" } },
          opts
        );
        return Match.findOneAndUpdate(
          { _id: matchId },
          { $set: updates },
          { returnDocument: "after", ...opts }
        ).lean();
      });
      return serializeMatchSummary(updated);
    });

    if (this.hooks.onMatchState) {
      this.hooks.onMatchState({
        type: "match_state",
        matchId,
        status: summary.status,
        cycle: summary.cycle,
        innings: summary.innings,
        resultText: null,
        target: null,
        match: summary,
      });
    }
    return summary;
  }

  async checkStorageUsage() {
    try {
      const db = mongoose.connection.db;
      if (!db) return null;
      const stats = await db.stats();
      const totalBytes = (stats.storageSize || 0) + (stats.indexSize || 0);
      const ratio = totalBytes / ATLAS_M0_LIMIT_BYTES;
      if (ratio >= STORAGE_ALERT_RATIO) {
        console.warn(
          `[storage] WARNING: MongoDB usage at ${(ratio * 100).toFixed(1)}% (${(
            totalBytes /
            (1024 * 1024)
          ).toFixed(1)} MB / 512 MB). No balls are auto-deleted; plan storage upgrade or archive closed cycles.`
        );
      }
      return { totalBytes, ratio };
    } catch {
      return null;
    }
  }

  start() {
    if (this._running) return;
    this._running = true;

    const tick = async () => {
      if (!this._running) return;
      try {
        const hasLease = await this.acquireLease(this.matchId);
        if (hasLease) {
          await this.stepMatch(this.matchId);
        }
      } catch (err) {
        console.error("[sim] Tick error:", err?.message || err);
      } finally {
        if (this._running) {
          this._timer = setTimeout(tick, this.intervalMs);
          this._timer.unref?.();
        }
      }
    };

    this._timer = setTimeout(tick, this.intervalMs);
    this._timer.unref?.();

    this.checkStorageUsage();
    this._storageTimer = setInterval(() => this.checkStorageUsage(), 6 * 60 * 60 * 1000);
    this._storageTimer.unref?.();
  }

  async stop() {
    this._running = false;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    if (this._storageTimer) {
      clearInterval(this._storageTimer);
      this._storageTimer = null;
    }
    await this.releaseLease(this.matchId).catch(() => {});
  }
}
