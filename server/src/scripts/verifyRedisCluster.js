/**
 * Real two-instance Redis Pub/Sub cluster verification script (G1).
 * Spawns 2 actual Node.js server processes connected to the same MONGODB_URI & REDIS_URL.
 *
 * Usage:
 *   node src/scripts/verifyRedisCluster.js
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { getEnvConfig } from "../config/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverEntry = path.resolve(__dirname, "..", "server.js");

const cfg = getEnvConfig();
if (!cfg.mongoUri || !cfg.redisUrl) {
  console.error("Both MONGODB_URI and REDIS_URL must be set in .env to run real 2-instance verification.");
  process.exit(1);
}

const PORT_A = 4011;
const PORT_B = 4012;

function spawnInstance(port) {
  return spawn(process.execPath, [serverEntry], {
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function waitForHealth(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Instance on port ${port} failed to become healthy`);
}

function connectWs(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo`);
    const balls = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "ball") balls.push({ seq: msg.seq, at: performance.now() });
    });
    ws.once("open", () => resolve({ ws, balls }));
    ws.once("error", reject);
  });
}

const procA = spawnInstance(PORT_A);
const procB = spawnInstance(PORT_B);

procA.stdout.on("data", (d) => process.stdout.write(`[A] ${d}`));
procB.stdout.on("data", (d) => process.stdout.write(`[B] ${d}`));
procA.stderr.on("data", (d) => process.stderr.write(`[A:err] ${d}`));
procB.stderr.on("data", (d) => process.stderr.write(`[B:err] ${d}`));

try {
  await Promise.all([waitForHealth(PORT_A), waitForHealth(PORT_B)]);
  // Allow one lease tick
  await new Promise((r) => setTimeout(r, 3500));

  const statusA = await fetch(`http://127.0.0.1:${PORT_A}/api/cluster/status`).then((r) => r.json());
  const statusB = await fetch(`http://127.0.0.1:${PORT_B}/api/cluster/status`).then((r) => r.json());
  console.log("CLUSTER_STATUS_A:", JSON.stringify(statusA));
  console.log("CLUSTER_STATUS_B:", JSON.stringify(statusB));

  const leaderCount = [statusA.isSimLeader, statusB.isSimLeader].filter(Boolean).length;
  console.log("ACTIVE_SIM_LEADERS:", leaderCount);

  const clientA = await connectWs(PORT_A);
  const clientB = await connectWs(PORT_B);

  await new Promise((r) => setTimeout(r, 10_000));

  const seqsA = [...new Set(clientA.balls.map((b) => b.seq))];
  const seqsB = [...new Set(clientB.balls.map((b) => b.seq))];
  console.log("INSTANCE_A_SEQS:", seqsA);
  console.log("INSTANCE_B_SEQS:", seqsB);

  // Measure cross-instance propagation deltas for shared seqs
  const mapA = new Map(clientA.balls.map((b) => [b.seq, b.at]));
  const mapB = new Map(clientB.balls.map((b) => [b.seq, b.at]));
  const deltas = [];
  for (const seq of seqsA) {
    if (mapB.has(seq)) deltas.push(Number(Math.abs(mapB.get(seq) - mapA.get(seq)).toFixed(2)));
  }
  console.log("CROSS_INSTANCE_DELTAS_MS:", deltas);

  clientA.ws.close();
  clientB.ws.close();

  const ok =
    statusA.redis.connected &&
    statusB.redis.connected &&
    leaderCount === 1 &&
    seqsA.length >= 2 &&
    JSON.stringify(seqsA) === JSON.stringify(seqsB);

  console.log("REAL_TWO_INSTANCE_VERIFIED:", ok);
  if (!ok) process.exitCode = 1;
} finally {
  procA.kill("SIGTERM");
  procB.kill("SIGTERM");
}
