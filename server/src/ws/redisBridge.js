import crypto from "node:crypto";
import Redis from "ioredis";

const CHANNEL_PREFIX = "krikbuzz:match:";
const CHANNEL_PATTERN = "krikbuzz:match:*";
const MAX_SEEN_IDS = 2000;

/**
 * Redis Pub/Sub bridge for horizontal WebSocket hub scaling (G1).
 *
 * - Disabled cleanly when `REDIS_URL` is not configured.
 * - Uses separate publisher and subscriber connections (Redis Pub/Sub requirement).
 * - Tags every message with `origin` (unique instanceId) + `msgId` so senders never
 *   echo their own events and reconnections never duplicate broadcasts.
 * - Bundles `ball` + `match_sync` into ONE Redis PUBLISH to halve command usage.
 * - Gracefully handles Redis disconnects/reconnects without crashing the HTTP/WS server.
 */
export function createRedisBridge({
  redisUrl,
  instanceId = `${process.pid}-${crypto.randomBytes(4).toString("hex")}`,
  onRemoteMessage = null,
  customClientFactory = null, // injectable mock Pub/Sub broker for automated unit tests
} = {}) {
  const stats = {
    enabled: Boolean(redisUrl || customClientFactory),
    connected: false,
    published: 0,
    received: 0,
    deduped: 0,
    errors: 0,
    lastError: null,
  };

  if (!stats.enabled) {
    return {
      instanceId,
      enabled: false,
      start: async () => {},
      publish: async () => false,
      getStatus: () => ({ ...stats }),
      close: async () => {},
    };
  }

  const seenIds = new Set();
  const seenQueue = [];

  function rememberMsgId(msgId) {
    if (!msgId) return false;
    if (seenIds.has(msgId)) return true;
    seenIds.add(msgId);
    seenQueue.push(msgId);
    if (seenQueue.length > MAX_SEEN_IDS) {
      const oldest = seenQueue.shift();
      seenIds.delete(oldest);
    }
    return false;
  }

  function makeRedisClient(role) {
    if (customClientFactory) return customClientFactory(role);
    const client = new Redis(redisUrl, {
      lazyConnect: true,
      enableReadyCheck: true,
      maxRetriesPerRequest: 2,
      retryStrategy: (times) => Math.min(10_000, 500 * Math.pow(2, Math.min(times - 1, 5))),
      tls: redisUrl.startsWith("rediss://") ? {} : undefined,
    });
    client.on("error", (err) => {
      stats.errors += 1;
      stats.lastError = err?.message || "Redis error";
      stats.connected = false;
    });
    client.on("ready", () => {
      if (role === "sub") stats.connected = true;
    });
    client.on("close", () => {
      if (role === "sub") stats.connected = false;
    });
    return client;
  }

  const pub = makeRedisClient("pub");
  const sub = makeRedisClient("sub");

  let messageHandler = onRemoteMessage;

  function handleRawMessage(_pattern, _channel, raw) {
    let envelope;
    try {
      envelope = JSON.parse(raw);
    } catch {
      return;
    }
    if (!envelope || typeof envelope !== "object") return;
    if (envelope.origin === instanceId) return; // sender already fanned out locally
    if (rememberMsgId(envelope.msgId)) {
      stats.deduped += 1;
      return;
    }
    stats.received += 1;
    if (messageHandler) {
      messageHandler(envelope);
    }
  }

  async function start(handler = null) {
    if (handler) messageHandler = handler;

    if (!customClientFactory) {
      await Promise.all([pub.connect(), sub.connect()]);
    }

    sub.on("pmessage", handleRawMessage);
    await sub.psubscribe(CHANNEL_PATTERN);
    stats.connected = true;
  }

  async function publish(matchId, kind, payload) {
    if (!matchId || !kind) return false;
    const msgId = `${instanceId}:${Date.now()}:${crypto.randomBytes(3).toString("hex")}`;
    const envelope = {
      origin: instanceId,
      msgId,
      matchId,
      kind, // "ball_bundle" | "event"
      payload,
      ts: Date.now(),
    };
    const serialized = JSON.stringify(envelope);
    try {
      await pub.publish(`${CHANNEL_PREFIX}${matchId}`, serialized);
      stats.published += 1;
      return true;
    } catch (err) {
      stats.errors += 1;
      stats.lastError = err?.message || "Redis publish failed";
      return false;
    }
  }

  async function close() {
    stats.connected = false;
    try {
      sub.off("pmessage", handleRawMessage);
      if (typeof sub.punsubscribe === "function") {
        await sub.punsubscribe(CHANNEL_PATTERN).catch(() => {});
      }
    } catch {
      // ignore
    }
    await Promise.allSettled([
      typeof pub.quit === "function" ? pub.quit() : Promise.resolve(),
      typeof sub.quit === "function" ? sub.quit() : Promise.resolve(),
    ]);
  }

  return {
    instanceId,
    enabled: true,
    start,
    publish,
    getStatus: () => ({ ...stats, instanceId }),
    close,
  };
}
