import { listCurrentCycleSummaries } from "../ai/summary.js";
import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { AppError } from "../utils/errors.js";
import {
  buildPlayerLookup,
  buildScorecard,
  hydrateBall,
  serializeMatchSummary,
} from "../ws/protocol.js";

export async function listMatches() {
  const matches = await Match.find({}).sort({ _id: 1 }).lean();
  return matches.map(serializeMatchSummary);
}

export async function getMatchDetail(matchId) {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }
  const inningsSummaries = await listCurrentCycleSummaries(matchId, match.cycle);
  return {
    match: serializeMatchSummary(match),
    scorecard: buildScorecard(match),
    inningsSummaries,
  };
}

/**
 * Paginated replay query (used when caller passes an explicit `?limit=<N>`).
 */
export async function getBallsSince(matchId, { since = 0, limit = 500 } = {}) {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }

  const safeSince = Number(since);
  if (!Number.isInteger(safeSince) || safeSince < 0) {
    throw new AppError(400, "Query parameter `since` must be a non-negative integer.", "VALIDATION_ERROR");
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || 500), 1000);
  const docs = await Ball.find({ m: matchId, s: { $gt: safeSince } })
    .sort({ s: 1 })
    .limit(safeLimit + 1)
    .lean();

  const hasMore = docs.length > safeLimit;
  const page = hasMore ? docs.slice(0, safeLimit) : docs;
  const lookup = buildPlayerLookup(match);
  const balls = page.map((b) => hydrateBall(b, match, lookup));
  const nextSince = balls.length > 0 ? balls[balls.length - 1].seq : safeSince;

  return {
    balls,
    lastSeq: match.lastSeq,
    hasMore,
    nextSince,
  };
}

/**
 * Streams EVERY ball after `since` strictly ascending using a MongoDB cursor
 * and chunked JSON output — zero silent truncation & O(1) server memory!
 * Properly handles mid-stream client disconnects, backpressure `drain` events,
 * and guaranteed cursor cleanup in `finally`.
 */
export async function streamAllBallsSince(res, matchId, { since = 0, req = null } = {}) {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }

  const safeSince = Number(since);
  if (!Number.isInteger(safeSince) || safeSince < 0) {
    throw new AppError(400, "Query parameter `since` must be a non-negative integer.", "VALIDATION_ERROR");
  }

  const lookup = buildPlayerLookup(match);
  const cursor = Ball.find({ m: matchId, s: { $gt: safeSince } })
    .sort({ s: 1 })
    .lean()
    .cursor({ batchSize: 500 });

  let clientClosed = false;
  const onDisconnect = () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  };
  res.once("close", onDisconnect);
  if (req) req.once("aborted", onDisconnect);

  res.status(200);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");

  let first = true;
  let lastWrittenSeq = safeSince;

  try {
    res.write('{"balls":[');
    for await (const doc of cursor) {
      if (clientClosed || res.destroyed) {
        break;
      }
      const chunk = (first ? "" : ",") + JSON.stringify(hydrateBall(doc, match, lookup));
      first = false;
      lastWrittenSeq = doc.s;

      if (!res.write(chunk)) {
        await new Promise((resolve) => {
          const cleanup = () => {
            res.off("drain", onDrain);
            res.off("close", onClose);
            resolve();
          };
          const onDrain = () => cleanup();
          const onClose = () => {
            clientClosed = true;
            cleanup();
          };
          res.once("drain", onDrain);
          res.once("close", onClose);
        });
      }
    }

    if (!clientClosed && !res.destroyed) {
      res.end(
        `],"lastSeq":${match.lastSeq},"hasMore":false,"nextSince":${lastWrittenSeq}}`
      );
    }
  } catch (err) {
    if (!res.headersSent) throw err;
    if (!res.destroyed) res.destroy(err);
  } finally {
    res.off("close", onDisconnect);
    if (req) req.off("aborted", onDisconnect);
    await cursor.close().catch(() => {});
  }
}

export async function handleAdminSimulate(scheduler, matchId, payload = {}) {
  const exists = await Match.exists({ _id: matchId });
  if (!exists) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }

  const action = payload.action || "ball";

  if (action === "pause") {
    const match = await scheduler.setAutoRun(matchId, false);
    return { action: "pause", match };
  }

  if (action === "resume") {
    const match = await scheduler.setAutoRun(matchId, true);
    return { action: "resume", match };
  }

  if (action === "restart") {
    const match = await scheduler.restartCycle(matchId);
    return { action: "restart", match };
  }

  if (action !== "ball") {
    throw new AppError(400, `Unsupported simulate action "${action}".`, "VALIDATION_ERROR");
  }

  const count = payload.count === undefined ? 1 : Number(payload.count);
  if (!Number.isInteger(count) || count < 1 || count > 10) {
    throw new AppError(400, "Simulate `count` must be an integer between 1 and 10.", "VALIDATION_ERROR");
  }

  const balls = [];
  let latestMatch = null;
  for (let i = 0; i < count; i += 1) {
    const res = await scheduler.stepMatch(matchId, {
      ignorePause: true,
      forceAdvancePhase: true,
      forcedOutcome: payload.outcome || null,
    });
    if (res?.ball) balls.push(res.ball);
    if (res?.match) latestMatch = res.match;
  }

  return {
    ball: balls.length > 0 ? balls[balls.length - 1] : null,
    balls,
    match: latestMatch,
  };
}
