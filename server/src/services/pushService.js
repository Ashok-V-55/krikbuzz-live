import crypto from "node:crypto";
import { sendNotification, setVapidDetails } from "web-push";
import { PushDeliveryLog } from "../models/PushDeliveryLog.js";
import { PushSubscription } from "../models/PushSubscription.js";
import { AppError } from "../utils/errors.js";

/**
 * Strict SSRF protection: allow ONLY HTTPS endpoints hosted by official browser
 * push services. Blocks http://, localhost, private IPs, metadata hosts, and
 * arbitrary attacker-controlled domains.
 */
const ALLOWED_PUSH_HOSTS = [
  "fcm.googleapis.com",
  "android.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "notify.windows.com",
  "push.apple.com",
  "push.api.opera.com",
  "api.push.samsung.com",
];

const BASE64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const MAX_CONCURRENCY = 10;
const MAX_FAILURES_BEFORE_PRUNE = 5;

function isAllowedPushHost(hostname) {
  const host = hostname.toLowerCase();
  return ALLOWED_PUSH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

export function hashEndpoint(endpoint) {
  return crypto.createHash("sha256").update(endpoint).digest("hex");
}

export function validatePushSubscription(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError(400, "Push subscription must be a JSON object.", "VALIDATION_ERROR");
  }
  const { endpoint, keys } = raw;
  if (typeof endpoint !== "string" || endpoint.length < 16 || endpoint.length > 2048) {
    throw new AppError(400, "Invalid push subscription endpoint.", "VALIDATION_ERROR");
  }

  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new AppError(400, "Push subscription endpoint must be a valid URL.", "VALIDATION_ERROR");
  }

  if (parsed.protocol !== "https:") {
    throw new AppError(400, "Push subscription endpoint must use HTTPS.", "SSRF_BLOCKED");
  }
  if (parsed.username || parsed.password) {
    throw new AppError(400, "Push subscription endpoint must not contain credentials.", "SSRF_BLOCKED");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new AppError(400, "Push subscription endpoint must use default HTTPS port 443.", "SSRF_BLOCKED");
  }
  if (!isAllowedPushHost(parsed.hostname)) {
    throw new AppError(
      400,
      "Push subscription host is not an approved browser push service.",
      "SSRF_BLOCKED"
    );
  }

  if (!keys || typeof keys !== "object" || Array.isArray(keys)) {
    throw new AppError(400, "Push subscription keys are required.", "VALIDATION_ERROR");
  }
  const { p256dh, auth } = keys;
  if (
    typeof p256dh !== "string" ||
    p256dh.length < 40 ||
    p256dh.length > 200 ||
    !BASE64URL_RE.test(p256dh)
  ) {
    throw new AppError(400, "Invalid push subscription p256dh key.", "VALIDATION_ERROR");
  }
  if (
    typeof auth !== "string" ||
    auth.length < 12 ||
    auth.length > 80 ||
    !BASE64URL_RE.test(auth)
  ) {
    throw new AppError(400, "Invalid push subscription auth key.", "VALIDATION_ERROR");
  }

  return {
    endpoint: parsed.toString(),
    endpointHash: hashEndpoint(parsed.toString()),
    keys: { p256dh, auth },
  };
}

export function buildWicketPayload(ball, rawMatch = null) {
  const wicketType = ball.wicketType ? ball.wicketType.replace(/_/g, " ") : "out";
  const battingKey = rawMatch?.inningsState?.[ball.innings - 1]?.battingTeamKey;
  const teamShort = battingKey ? rawMatch.teams?.[battingKey]?.shortName : null;
  const score = ball.scoreAfter
    ? `${teamShort ? `${teamShort} ` : ""}${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} ov)`
    : "";

  return {
    type: "wicket",
    matchId: ball.matchId,
    cycle: ball.cycle,
    seq: ball.seq,
    title: `WICKET! ${ball.batterName} (${wicketType})`,
    body: score
      ? `${score} · Over ${ball.overLabel} · Bowled by ${ball.bowlerName}`
      : `Over ${ball.overLabel} · Bowled by ${ball.bowlerName}`,
    tag: `krikbuzz-wicket-${ball.matchId}-${ball.seq}`,
    url: "/",
    timestamp: Date.now(),
  };
}

export function createPushService({
  vapid = {},
  instanceId = `push-${process.pid}`,
  sender = null, // injectable mock sender for automated tests
} = {}) {
  const hasVapid = Boolean(vapid.publicKey && vapid.privateKey);
  const enabled = Boolean(sender || hasVapid);

  if (hasVapid && !sender) {
    setVapidDetails(
      vapid.subject || "mailto:admin@krikbuzz-live.example",
      vapid.publicKey,
      vapid.privateKey
    );
  }

  const sendFn =
    sender ||
    ((sub, payloadStr) =>
      sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
        },
        payloadStr,
        { TTL: 60, urgency: "high", timeout: 5000 }
      ));

  async function subscribe({ matchId = "demo", subscription, userId = null }) {
    const clean = validatePushSubscription(subscription);
    const existing = await PushSubscription.findOne({ endpoint: clean.endpoint }).lean();
    if (
      existing &&
      existing.userId &&
      (!userId || existing.userId.toString() !== String(userId))
    ) {
      throw new AppError(
        403,
        "This push subscription belongs to another account.",
        "FORBIDDEN"
      );
    }

    await PushSubscription.findOneAndUpdate(
      { endpoint: clean.endpoint },
      {
        $set: {
          endpoint: clean.endpoint,
          endpointHash: clean.endpointHash,
          keys: clean.keys,
          matchId,
          userId: existing?.userId || userId || null,
          failureCount: 0,
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    return { subscribed: true, matchId };
  }

  async function unsubscribe({ matchId = "demo", endpoint, userId = null }) {
    if (typeof endpoint !== "string" || endpoint.length < 16 || endpoint.length > 2048) {
      throw new AppError(400, "Valid subscription endpoint is required.", "VALIDATION_ERROR");
    }
    const existing = await PushSubscription.findOne({ matchId, endpoint }).lean();
    if (!existing) {
      return { subscribed: false, matchId };
    }
    if (
      existing.userId &&
      (!userId || existing.userId.toString() !== String(userId))
    ) {
      throw new AppError(
        403,
        "You cannot remove another user's push subscription.",
        "FORBIDDEN"
      );
    }
    await PushSubscription.deleteOne({ _id: existing._id });
    return { subscribed: false, matchId };
  }

  async function notifyWicket(ball, rawMatch = null) {
    if (!enabled || !ball?.isWicket || !ball.matchId || !Number.isInteger(ball.seq)) {
      return { skipped: true, reason: enabled ? "not_wicket" : "disabled" };
    }

    // Distributed idempotency claim across all Redis-connected instances
    try {
      await PushDeliveryLog.create({
        matchId: ball.matchId,
        seq: ball.seq,
        eventType: "wicket",
        instanceId,
      });
    } catch (err) {
      if (err?.code === 11000) {
        return { skipped: true, reason: "duplicate_wicket" };
      }
      throw err;
    }

    const subs = await PushSubscription.find({ matchId: ball.matchId }).lean();
    if (subs.length === 0) {
      return { sent: 0, failed: 0, pruned: 0 };
    }

    const payload = buildWicketPayload(ball, rawMatch);
    const payloadStr = JSON.stringify(payload);
    let sent = 0;
    let failed = 0;
    let pruned = 0;

    for (let i = 0; i < subs.length; i += MAX_CONCURRENCY) {
      const batch = subs.slice(i, i + MAX_CONCURRENCY);
      await Promise.allSettled(
        batch.map(async (sub) => {
          try {
            await sendFn(sub, payloadStr, payload);
            sent += 1;
            await PushSubscription.updateOne(
              { _id: sub._id },
              { $set: { failureCount: 0, lastSuccessAt: new Date() } }
            );
          } catch (err) {
            const status = err?.statusCode || err?.status || 0;
            if (status === 404 || status === 410) {
              // Expired / unsubscribed browser endpoint -> prune immediately
              await PushSubscription.deleteOne({ _id: sub._id });
              pruned += 1;
            } else {
              failed += 1;
              const nextFail = (sub.failureCount || 0) + 1;
              if (nextFail >= MAX_FAILURES_BEFORE_PRUNE) {
                await PushSubscription.deleteOne({ _id: sub._id });
                pruned += 1;
              } else {
                await PushSubscription.updateOne(
                  { _id: sub._id },
                  { $set: { failureCount: nextFail, lastFailureAt: new Date() } }
                );
              }
            }
          }
        })
      );
    }

    await PushDeliveryLog.updateOne(
      { matchId: ball.matchId, seq: ball.seq },
      { $set: { sentCount: sent, failedCount: failed, prunedCount: pruned } }
    ).catch(() => {});

    return { sent, failed, pruned, payload };
  }

  return {
    enabled,
    getPublicKey: () => (hasVapid ? vapid.publicKey : null),
    subscribe,
    unsubscribe,
    notifyWicket,
  };
}
