import mongoose from "mongoose";
import { withTransaction } from "../db/withTransaction.js";
import { Ball } from "../models/Ball.js";
import { LeaderboardEntry } from "../models/LeaderboardEntry.js";
import { Match } from "../models/Match.js";
import { Prediction, PREDICTION_BUCKETS } from "../models/Prediction.js";
import { AppError } from "../utils/errors.js";

/**
 * Assumption (documented in ARCHITECTURE.md §15 & DEVELOPMENT_PROGRESS.md):
 * The official prompt states "10 for the right bucket, 3 for the next one".
 * We interpret "the next one" as the symmetric adjacent bucket:
 *   |predictedIndex - actualIndex| === 1 -> 3 points
 *   (e.g., actual `6-10` awards 3 pts to both `0-5` and `11+`).
 */
export function getBucketForRuns(runs) {
  if (runs <= 5) return "0-5";
  if (runs <= 10) return "6-10";
  return "11+";
}

export function calculatePredictionPoints(predictedBucket, actualBucket) {
  const predIdx = PREDICTION_BUCKETS.indexOf(predictedBucket);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actualIdx === -1) return 0;
  const diff = Math.abs(predIdx - actualIdx);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export async function submitPrediction({ matchId, user, innings, over, bucket }) {
  try {
    const prediction = await withTransaction(async (session) => {
      const opts = session ? { session } : {};

      // Touching `matches` inside the transaction ensures a write conflict if ball 1
      // of `over` is concurrently bowled by the simulator.
      const match = await Match.findOneAndUpdate(
        { _id: matchId },
        { $set: { updatedAt: new Date() } },
        { returnDocument: "after", ...opts }
      );

      if (!match) {
        throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
      }

      if (match.status !== "live") {
        throw new AppError(
          409,
          "Predictions are closed while the match is not live.",
          "MATCH_NOT_LIVE"
        );
      }

      const maxOvers = match.maxOvers || 20;
      if (over < 1 || over > maxOvers) {
        throw new AppError(400, `Over must be between 1 and ${maxOvers}.`, "VALIDATION_ERROR");
      }

      if (innings < match.innings) {
        throw new AppError(409, "That innings has already completed.", "OVER_LOCKED");
      }

      if (innings === match.innings) {
        const inn = match.inningsState[match.innings - 1];
        const startedOver = inn?.currentStartedOver ?? 0;
        if (over <= startedOver) {
          throw new AppError(
            409,
            `Predictions for over ${over} are locked because the over has already started.`,
            "OVER_LOCKED"
          );
        }
      }

      const [created] = await Prediction.create(
        [
          {
            matchId,
            cycle: match.cycle,
            userId: user.id,
            userName: user.name,
            innings,
            over,
            bucket,
            status: "open",
          },
        ],
        opts
      );

      // Non-transactional fallback guard (non-production only)
      if (!session) {
        const ballAlreadyBowled = await Ball.exists({
          m: matchId,
          c: match.cycle,
          i: innings,
          o: over,
        });
        if (ballAlreadyBowled) {
          await Prediction.deleteOne({ _id: created._id });
          throw new AppError(
            409,
            `Predictions for over ${over} are locked because the over has already started.`,
            "OVER_LOCKED"
          );
        }
      }

      return created;
    });

    return {
      id: prediction._id.toString(),
      matchId: prediction.matchId,
      cycle: prediction.cycle,
      userId: prediction.userId.toString(),
      userName: prediction.userName,
      innings: prediction.innings,
      over: prediction.over,
      bucket: prediction.bucket,
      status: prediction.status,
      createdAt: prediction.createdAt,
    };
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError(
        409,
        "You have already submitted a prediction for this over.",
        "DUPLICATE_PREDICTION"
      );
    }
    throw err;
  }
}

export async function lockOverPredictions({ matchId, cycle, innings, over, now = new Date(), session = null }) {
  const opts = session ? { session } : {};
  const result = await Prediction.updateMany(
    { matchId, cycle, innings, over, status: "open" },
    { $set: { status: "locked", lockedAt: now } },
    opts
  );
  return result.modifiedCount || 0;
}

/**
 * Idempotent scoring: flips each open/locked prediction atomically to `scored`
 * BEFORE incrementing `leaderboard_entries`. Even if called twice for the same
 * over (e.g., retry or crash recovery sweep), points cannot be double-counted.
 */
export async function scoreOverPredictions({
  matchId,
  cycle,
  innings,
  over,
  actualRuns,
  now = new Date(),
  session = null,
}) {
  const opts = session ? { session } : {};
  const actualBucket = getBucketForRuns(actualRuns);

  const candidates = await Prediction.find(
    {
      matchId,
      cycle,
      innings,
      over,
      status: { $in: ["open", "locked"] },
    },
    null,
    opts
  ).lean();

  let scoredCount = 0;

  for (const cand of candidates) {
    const points = calculatePredictionPoints(cand.bucket, actualBucket);

    const transitioned = await Prediction.findOneAndUpdate(
      { _id: cand._id, status: { $in: ["open", "locked"] } },
      {
        $set: {
          status: "scored",
          actualRuns,
          actualBucket,
          pointsAwarded: points,
          scoredAt: now,
        },
      },
      { returnDocument: "after", ...opts }
    );

    if (!transitioned) {
      // Another worker or earlier sweep already scored this prediction.
      continue;
    }

    await LeaderboardEntry.findOneAndUpdate(
      { matchId, userId: cand.userId },
      {
        $set: { userName: cand.userName, lastScoredAt: now },
        $inc: {
          totalPoints: points,
          exactHits: points === 10 ? 1 : 0,
          adjacentHits: points === 3 ? 1 : 0,
          predictionsScored: 1,
        },
      },
      { upsert: true, ...opts }
    );

    scoredCount += 1;
  }

  return scoredCount;
}

export async function voidFutureOverPredictions({
  matchId,
  cycle,
  innings,
  afterOver,
  session = null,
}) {
  const opts = session ? { session } : {};
  const result = await Prediction.updateMany(
    {
      matchId,
      cycle,
      innings,
      over: { $gt: afterOver },
      status: { $in: ["open", "locked"] },
    },
    { $set: { status: "voided" } },
    opts
  );
  return result.modifiedCount || 0;
}

export async function getLeaderboard(matchId, { cycle = "all", limit = 50 } = {}) {
  const matchExists = await Match.exists({ _id: matchId });
  if (!matchExists) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);

  if (cycle !== "all") {
    const cycleNum = Number.parseInt(String(cycle), 10);
    if (!Number.isInteger(cycleNum) || cycleNum < 1) {
      throw new AppError(400, "Query parameter `cycle` must be 'all' or a positive integer.", "VALIDATION_ERROR");
    }

    const rows = await Prediction.aggregate([
      { $match: { matchId, cycle: cycleNum, status: "scored" } },
      {
        $group: {
          _id: "$userId",
          userName: { $last: "$userName" },
          totalPoints: { $sum: "$pointsAwarded" },
          exactHits: { $sum: { $cond: [{ $eq: ["$pointsAwarded", 10] }, 1, 0] } },
          adjacentHits: { $sum: { $cond: [{ $eq: ["$pointsAwarded", 3] }, 1, 0] } },
          predictionsScored: { $sum: 1 },
          lastScoredAt: { $max: "$scoredAt" },
        },
      },
      { $sort: { totalPoints: -1, exactHits: -1, lastScoredAt: 1 } },
      { $limit: safeLimit },
    ]);

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r._id.toString(),
      name: r.userName,
      points: r.totalPoints,
      exactHits: r.exactHits,
      adjacentHits: r.adjacentHits,
      predictionsScored: r.predictionsScored,
    }));
  }

  const entries = await LeaderboardEntry.find({ matchId })
    .sort({ totalPoints: -1, exactHits: -1, lastScoredAt: 1 })
    .limit(safeLimit)
    .lean();

  return entries.map((e, idx) => ({
    rank: idx + 1,
    userId: e.userId.toString(),
    name: e.userName,
    points: e.totalPoints,
    exactHits: e.exactHits,
    adjacentHits: e.adjacentHits,
    predictionsScored: e.predictionsScored,
  }));
}

export async function getUserPredictions(matchId, userId, { limit = 50 } = {}) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);
  const docs = await Prediction.find({
    matchId,
    userId: new mongoose.Types.ObjectId(userId),
  })
    .sort({ cycle: -1, innings: -1, over: -1 })
    .limit(safeLimit)
    .lean();

  return docs.map((p) => ({
    id: p._id.toString(),
    matchId: p.matchId,
    cycle: p.cycle,
    innings: p.innings,
    over: p.over,
    bucket: p.bucket,
    status: p.status,
    actualRuns: p.actualRuns,
    actualBucket: p.actualBucket,
    pointsAwarded: p.pointsAwarded,
    createdAt: p.createdAt,
  }));
}
