/**
 * Reusable 50-client WebSocket load test script (can target local OR deployed WSS URL).
 * Usage:
 *   node src/scripts/loadTestWs.js --url wss://your-host/ws --match demo --clients 50 --balls 5
 */
import { WebSocket } from "ws";

function parseArg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const wsBase = parseArg("url", "ws://localhost:4000/ws");
const matchId = parseArg("match", "demo");
const clientCount = Number.parseInt(parseArg("clients", "50"), 10);
const targetBalls = Number.parseInt(parseArg("balls", "5"), 10);

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

async function run() {
  console.log(`Connecting ${clientCount} WS clients to ${wsBase}?matchId=${matchId} ...`);
  const clients = [];
  const arrivalBySeq = new Map(); // seq -> [timestamps]
  const seqsPerClient = [];

  await Promise.all(
    Array.from({ length: clientCount }, (_, idx) => {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}?matchId=${encodeURIComponent(matchId)}`);
        const seen = new Set();
        seqsPerClient[idx] = [];
        clients.push(ws);

        ws.once("open", () => {});
        ws.on("message", (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === "sync_complete") {
            resolve();
          } else if (msg.type === "ball" && !seen.has(msg.seq)) {
            seen.add(msg.seq);
            seqsPerClient[idx].push(msg.seq);
            const now = performance.now();
            if (!arrivalBySeq.has(msg.seq)) arrivalBySeq.set(msg.seq, []);
            arrivalBySeq.get(msg.seq).push(now);
          }
        });
        ws.once("error", reject);
      });
    })
  );

  console.log(`All ${clientCount} clients synced. Waiting for ${targetBalls} live balls...`);
  const startBalls = new Map();
  let completedBalls = 0;
  const spreadsMs = [];

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Timed out after receiving ${completedBalls}/${targetBalls} full fan-outs`));
    }, Math.max(30_000, targetBalls * 10_000));

    const timer = setInterval(() => {
      for (const [seq, times] of arrivalBySeq.entries()) {
        if (!startBalls.has(seq) && times.length >= clientCount) {
          const first = Math.min(...times);
          const last = Math.max(...times);
          startBalls.set(seq, last - first);
          spreadsMs.push(last - first);
          completedBalls += 1;
          console.log(
            `  seq=${seq}: delivered to ${times.length}/${clientCount} clients (fan-out spread: ${(last - first).toFixed(2)}ms)`
          );
        }
      }
      if (completedBalls >= targetBalls) {
        clearInterval(timer);
        clearTimeout(timeout);
        resolve();
      }
    }, 100);
  });

  for (const ws of clients) ws.close();

  console.log(
    `DONE: p50 spread=${percentile(spreadsMs, 50).toFixed(2)}ms p95=${percentile(spreadsMs, 95).toFixed(2)}ms max=${Math.max(...spreadsMs).toFixed(2)}ms`
  );
  if (Math.max(...spreadsMs) >= 1000) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error("Load test failed:", err?.message || err);
  process.exit(1);
});
