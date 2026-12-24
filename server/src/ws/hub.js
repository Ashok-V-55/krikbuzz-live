import { WebSocket, WebSocketServer } from "ws";
import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import { buildPlayerLookup, hydrateBall, serializeMatchSummary } from "./protocol.js";

const DEFAULT_HEARTBEAT_MS = 25_000;
const MAX_BUFFERED_AMOUNT_BYTES = 1024 * 1024; // 1 MB backpressure limit
const MAX_SYNC_BUFFER_LENGTH = 1000;
const REPLAY_BATCH_SIZE = 500;
const INITIAL_SNAPSHOT_BALLS = 24;

function safeSend(ws, dataString) {
  if (ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > MAX_BUFFERED_AMOUNT_BYTES) {
    // Slow consumer backpressure protection: close so client reconnects cleanly with lastSeq
    ws.close(4008, "Slow consumer backpressure");
    return false;
  }
  ws.send(dataString);
  return true;
}

/**
 * Native WebSocket hub mounted at `/ws?matchId=<id>&since=<seq>`.
 *
 * Race-condition-safe replay algorithm:
 * 1. Register client in match room with `state = "SYNCING"` and `buffer = []`
 *    BEFORE issuing any MongoDB replay query.
 * 2. Live balls emitted while DB replay is in flight are appended to `client.buffer`.
 * 3. Stream all missed balls (`seq > since`) from MongoDB in ascending `seq` order.
 * 4. In one synchronous event-loop turn: sort `client.buffer`, drop any `seq <= lastSentSeq`
 *    (deduplication), send the rest, promote `state = "LIVE"`, and clear `buffer`.
 */
export function attachWsHub(
  httpServer,
  {
    heartbeatIntervalMs = DEFAULT_HEARTBEAT_MS,
    replayBatchSize = REPLAY_BATCH_SIZE,
    onBeforeReplayQuery = null, // test hook to deterministically inject concurrent live writes
  } = {}
) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
  const rooms = new Map(); // matchId -> Set<ClientState>

  function addClient(client) {
    let room = rooms.get(client.matchId);
    if (!room) {
      room = new Set();
      rooms.set(client.matchId, room);
    }
    room.add(client);
  }

  function removeClient(client) {
    const room = rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      rooms.delete(client.matchId);
    }
  }

  function broadcastBall(ballPayload) {
    const room = rooms.get(ballPayload.matchId);
    if (!room || room.size === 0) return 0;

    // Pre-serialize ONCE per ball for fast fan-out to 50–1,000+ clients
    const serialized = JSON.stringify(ballPayload);
    let sentLive = 0;

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (client.state === "SYNCING") {
        if (client.buffer.length >= MAX_SYNC_BUFFER_LENGTH) {
          client.ws.close(4008, "Sync buffer overflow");
          continue;
        }
        client.buffer.push({ seq: ballPayload.seq, serialized });
        continue;
      }

      if (ballPayload.seq <= client.lastSentSeq) {
        continue;
      }

      if (safeSend(client.ws, serialized)) {
        client.lastSentSeq = ballPayload.seq;
        sentLive += 1;
      }
    }

    return sentLive;
  }

  function broadcastEvent(matchId, eventObj) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return 0;
    const serialized = JSON.stringify(eventObj);
    let sent = 0;

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (safeSend(client.ws, serialized)) {
        sent += 1;
      }
    }
    return sent;
  }

  async function syncAndPromote(client, hasExplicitSince) {
    try {
      const match = await Match.findById(client.matchId).lean();
      if (!match) {
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(
            JSON.stringify({
              type: "error",
              code: "MATCH_NOT_FOUND",
              message: `Match "${client.matchId}" not found.`,
            })
          );
          client.ws.close(1008, "Match not found");
        }
        return;
      }

      const lookup = buildPlayerLookup(match);
      let replayedCount = 0;

      // Optional test hook allowing deterministic concurrent ball injection during replay
      if (onBeforeReplayQuery) {
        await onBeforeReplayQuery(client);
      }

      if (!hasExplicitSince) {
        // Fresh browser connect: send compact snapshot + last N balls immediately
        safeSend(
          client.ws,
          JSON.stringify({
            type: "snapshot",
            match: serializeMatchSummary(match),
            lastSeq: match.lastSeq,
          })
        );

        const recentDocs = await Ball.find({ m: client.matchId })
          .sort({ s: -1 })
          .limit(INITIAL_SNAPSHOT_BALLS)
          .lean();
        recentDocs.reverse();

        for (const doc of recentDocs) {
          if (client.ws.readyState !== WebSocket.OPEN) return;
          const payload = hydrateBall(doc, match, lookup);
          if (payload.seq > client.lastSentSeq) {
            safeSend(client.ws, JSON.stringify(payload));
            client.lastSentSeq = payload.seq;
            replayedCount += 1;
          }
        }
      } else {
        // Explicit `since=<seq>`: replay EVERY missed ball strictly ascending in bounded chunks
        let cursorSeq = client.since;
        while (client.ws.readyState === WebSocket.OPEN) {
          const batch = await Ball.find({ m: client.matchId, s: { $gt: cursorSeq } })
            .sort({ s: 1 })
            .limit(replayBatchSize)
            .lean();

          if (batch.length === 0) break;

          for (const doc of batch) {
            if (client.ws.readyState !== WebSocket.OPEN) return;
            const payload = hydrateBall(doc, match, lookup);
            if (payload.seq > client.lastSentSeq) {
              safeSend(client.ws, JSON.stringify(payload));
              client.lastSentSeq = payload.seq;
              replayedCount += 1;
            }
          }

          cursorSeq = batch[batch.length - 1].s;
          if (batch.length < replayBatchSize) break;
        }
      }

      if (client.ws.readyState !== WebSocket.OPEN) return;

      // Single synchronous event-loop turn: drain buffered live balls, deduplicate, promote!
      if (client.buffer.length > 0) {
        client.buffer.sort((a, b) => a.seq - b.seq);
        for (const item of client.buffer) {
          if (item.seq <= client.lastSentSeq) continue;
          if (safeSend(client.ws, item.serialized)) {
            client.lastSentSeq = item.seq;
            replayedCount += 1;
          }
        }
        client.buffer = [];
      }

      client.state = "LIVE";

      safeSend(
        client.ws,
        JSON.stringify({
          type: "sync_complete",
          matchId: client.matchId,
          lastSeq: client.lastSentSeq,
          replayedCount,
        })
      );
    } catch (err) {
      console.error("[ws] Replay error:", err?.message || err);
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(
          JSON.stringify({
            type: "error",
            code: "SYNC_ERROR",
            message: "Failed to synchronize match feed. Please reconnect.",
          })
        );
        client.ws.close(1011, "Sync failed");
      }
    }
  }

  function handleUpgrade(req, socket, head) {
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url || "", "http://localhost");
    } catch {
      socket.destroy();
      return;
    }

    if (parsedUrl.pathname !== "/ws") {
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, parsedUrl);
    });
  }

  httpServer.on("upgrade", handleUpgrade);

  wss.on("connection", (ws, parsedUrl) => {
    const matchId = (parsedUrl.searchParams.get("matchId") || "demo").trim();
    const rawSince = parsedUrl.searchParams.get("since");
    const hasExplicitSince = rawSince !== null && rawSince !== "";

    if (!matchId || matchId.length > 64 || /[^\w-]/.test(matchId)) {
      ws.send(
        JSON.stringify({
          type: "error",
          code: "INVALID_MATCH_ID",
          message: "Invalid matchId parameter.",
        })
      );
      ws.close(1008, "Invalid matchId");
      return;
    }

    let since = 0;
    if (hasExplicitSince) {
      if (!/^\d+$/.test(rawSince)) {
        ws.send(
          JSON.stringify({
            type: "error",
            code: "INVALID_SINCE",
            message: "Query parameter `since` must be a non-negative integer.",
          })
        );
        ws.close(1008, "Invalid since");
        return;
      }
      since = Number.parseInt(rawSince, 10);
    }

    const client = {
      ws,
      matchId,
      since,
      lastSentSeq: since,
      state: "SYNCING",
      buffer: [],
      isAlive: true,
      missedPongs: 0,
    };

    // CRITICAL: register client in SYNCING state BEFORE querying MongoDB!
    addClient(client);

    ws.on("pong", () => {
      client.isAlive = true;
      client.missedPongs = 0;
    });

    ws.on("close", () => {
      removeClient(client);
    });

    ws.on("error", () => {
      removeClient(client);
    });

    syncAndPromote(client, hasExplicitSince);
  });

  // Heartbeat loop to reap zombie sockets promptly
  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room) {
        if (!client.isAlive) {
          client.missedPongs += 1;
          if (client.missedPongs >= 2) {
            removeClient(client);
            client.ws.terminate();
            continue;
          }
        }
        client.isAlive = false;
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.ping();
        }
      }
    }
  }, heartbeatIntervalMs);
  heartbeat.unref?.();

  function getClientCount(matchId = null) {
    if (matchId) return rooms.get(matchId)?.size || 0;
    let total = 0;
    for (const room of rooms.values()) total += room.size;
    return total;
  }

  function close() {
    clearInterval(heartbeat);
    httpServer.off("upgrade", handleUpgrade);
    for (const client of wss.clients) {
      client.terminate();
    }
    return new Promise((resolve) => wss.close(() => resolve()));
  }

  return {
    wss,
    broadcastBall,
    broadcastEvent,
    getClientCount,
    close,
  };
}
