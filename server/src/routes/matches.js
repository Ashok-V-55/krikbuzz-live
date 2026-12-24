import { Router } from "express";
import { askMatch } from "../ai/ask.js";
import { optionalAuth, requireAuth } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { requireRole } from "../middleware/requireRole.js";
import { listChatMessages, postChatMessage } from "../services/chatService.js";
import {
  getBallsSince,
  getMatchDetail,
  handleAdminSimulate,
  listMatches,
  streamAllBallsSince,
} from "../services/matchService.js";
import { getLeaderboard, getUserPredictions, submitPrediction } from "../services/predictionService.js";
import { PREDICTION_BUCKETS } from "../models/Prediction.js";
import { AppError } from "../utils/errors.js";

export function createMatchRouter({
  scheduler,
  aiAdapter = null,
  pushService = null,
  onChatMessage = null,
} = {}) {
  const router = Router();

  const pushRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 10,
    keyFn: (req) => `${req.user?.id || req.ip}:push`,
    message: "Too many notification subscription requests. Please wait a minute.",
  });

  // Official M5 contract: exact 5 messages per 10 seconds per authenticated fan per match
  const chatRateLimiter = createRateLimiter({
    windowMs: 10_000,
    max: 5,
    keyFn: (req) => `${req.user?.id || req.ip}:${req.params.id}`,
    message: "Chat rate limit reached (5 messages per 10 seconds). Please slow down.",
  });

  const askRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 20,
    keyFn: (req) => `${req.user?.id || req.ip}:ask`,
    message: "Too many questions. Please wait a moment before asking again.",
  });

  // GET /api/matches
  router.get("/", async (_req, res, next) => {
    try {
      const matches = await listMatches();
      return res.status(200).json({ matches });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/matches/:id
  router.get("/:id", async (req, res, next) => {
    try {
      const detail = await getMatchDetail(req.params.id);
      return res.status(200).json(detail);
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/matches/:id/balls?since=<seq>
  router.get("/:id/balls", async (req, res, next) => {
    try {
      const rawSince = req.query.since;
      let since = 0;
      if (rawSince !== undefined && rawSince !== "") {
        if (typeof rawSince !== "string" || !/^\d+$/.test(rawSince)) {
          return next(
            new AppError(400, "Query parameter `since` must be a non-negative integer.", "VALIDATION_ERROR")
          );
        }
        since = Number.parseInt(rawSince, 10);
      }

      const rawLimit = req.query.limit;
      if (rawLimit === undefined || rawLimit === "") {
        // Official contract: without explicit `limit`, stream EVERY ball after `since`!
        await streamAllBallsSince(res, req.params.id, { since, req });
        return;
      }

      if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit)) {
        return next(
          new AppError(400, "Query parameter `limit` must be a positive integer.", "VALIDATION_ERROR")
        );
      }
      const limit = Number.parseInt(rawLimit, 10);
      if (limit < 1) {
        return next(
          new AppError(400, "Query parameter `limit` must be a positive integer.", "VALIDATION_ERROR")
        );
      }

      const result = await getBallsSince(req.params.id, { since, limit });
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/matches/:id/predictions  { innings, over, bucket }
  router.post("/:id/predictions", requireAuth, async (req, res, next) => {
    try {
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return next(new AppError(400, "Request body must be a JSON object.", "VALIDATION_ERROR"));
      }

      const { innings, over, bucket } = body;
      if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
        return next(new AppError(400, "`innings` must be 1 or 2.", "VALIDATION_ERROR"));
      }
      if (!Number.isInteger(over) || over < 1 || over > 20) {
        return next(new AppError(400, "`over` must be an integer between 1 and 20.", "VALIDATION_ERROR"));
      }
      if (typeof bucket !== "string" || !PREDICTION_BUCKETS.includes(bucket)) {
        return next(
          new AppError(400, "`bucket` must be one of '0-5', '6-10', or '11+'.", "VALIDATION_ERROR")
        );
      }

      const prediction = await submitPrediction({
        matchId: req.params.id,
        user: req.user,
        innings,
        over,
        bucket,
      });

      return res.status(201).json({ prediction });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/matches/:id/predictions/me
  router.get("/:id/predictions/me", requireAuth, async (req, res, next) => {
    try {
      const predictions = await getUserPredictions(req.params.id, req.user.id);
      return res.status(200).json({ predictions });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/matches/:id/leaderboard
  router.get("/:id/leaderboard", async (req, res, next) => {
    try {
      const cycle = typeof req.query.cycle === "string" && req.query.cycle ? req.query.cycle : "all";
      const leaderboard = await getLeaderboard(req.params.id, { cycle });
      return res.status(200).json({ leaderboard });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/matches/:id/chat
  router.get("/:id/chat", async (req, res, next) => {
    try {
      const limit = req.query.limit ? Number.parseInt(String(req.query.limit), 10) : 50;
      const messages = await listChatMessages(req.params.id, { limit });
      return res.status(200).json({ messages });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/matches/:id/chat  { text } (auth + 5/10s rate limit + AI moderation 422)
  router.post("/:id/chat", requireAuth, chatRateLimiter, async (req, res, next) => {
    try {
      const body = req.body;
      if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.text !== "string") {
        return next(new AppError(400, "`text` must be a non-empty string.", "VALIDATION_ERROR"));
      }
      const message = await postChatMessage({
        matchId: req.params.id,
        user: req.user,
        text: body.text,
        aiAdapter,
        onChatMessage,
      });
      return res.status(201).json({ message });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/matches/:id/ask  { question } -> { answer, ... }
  router.post("/:id/ask", optionalAuth, askRateLimiter, async (req, res, next) => {
    try {
      const body = req.body;
      if (
        !body ||
        typeof body !== "object" ||
        Array.isArray(body) ||
        typeof body.question !== "string" ||
        body.question.trim().length < 3 ||
        body.question.trim().length > 300
      ) {
        return next(
          new AppError(400, "`question` must be between 3 and 300 characters.", "VALIDATION_ERROR")
        );
      }

      const result = await askMatch({
        matchId: req.params.id,
        question: body.question,
        aiAdapter,
      });
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/matches/:id/push/subscribe (B1: SSRF-guarded, rate-limited)
  router.post("/:id/push/subscribe", optionalAuth, pushRateLimiter, async (req, res, next) => {
    try {
      if (!pushService || !pushService.enabled) {
        return next(
          new AppError(503, "Wicket push notifications are not configured on this server.", "PUSH_DISABLED")
        );
      }
      const result = await pushService.subscribe({
        matchId: req.params.id,
        subscription: req.body?.subscription ?? req.body,
        userId: req.user?.id || null,
      });
      return res.status(201).json(result);
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/matches/:id/push/unsubscribe (B1: rate-limited)
  router.post("/:id/push/unsubscribe", optionalAuth, pushRateLimiter, async (req, res, next) => {
    try {
      if (!pushService) {
        return res.status(200).json({ subscribed: false, matchId: req.params.id });
      }
      const endpoint = req.body?.endpoint ?? req.body?.subscription?.endpoint;
      const result = await pushService.unsubscribe({
        matchId: req.params.id,
        endpoint,
        userId: req.user?.id || null,
      });
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/matches/:id/simulate  (ADMIN ONLY)
  router.post("/:id/simulate", requireAuth, requireRole("admin"), async (req, res, next) => {
    try {
      if (!scheduler) {
        return next(new AppError(503, "Simulator is not available.", "SIMULATOR_UNAVAILABLE"));
      }
      const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
      const result = await handleAdminSimulate(scheduler, req.params.id, body);
      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
