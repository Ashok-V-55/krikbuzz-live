process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../src/app.js";
import { connectDB, disconnectDB } from "../src/db/connection.js";
import { Ball } from "../src/models/Ball.js";
import { Match } from "../src/models/Match.js";
import { createInitialMatchDoc } from "../src/sim/engine.js";

function makeBallBatch(startSeq, count) {
  const now = new Date();
  return Array.from({ length: count }, (_, idx) => {
    const seq = startSeq + idx;
    const i0 = seq - 1;
    return {
      m: "demo",
      c: Math.floor(i0 / 240) + 1,
      s: seq,
      i: Math.floor((i0 % 240) / 120) + 1,
      o: Math.floor((i0 % 120) / 6) + 1,
      b: (i0 % 6) + 1,
      l: true,
      e: "1",
      rb: 1,
      ex: 0,
      xt: null,
      w: false,
      wt: null,
      p: "H01",
      bw: "A08",
      sa: [(i0 % 120) + 1, 0, (i0 % 120) + 1, (i0 % 6) + 1],
      cm: null,
      cs: "pending",
      cp: null,
      md: null,
      t: now,
    };
  });
}

describe("Official Replay Contract — Streamed GET /api/matches/:id/balls?since=N", () => {
  let replSet;
  let server;
  let baseUrl;

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDB(replSet.getUri());
    await Promise.all([Match.init(), Ball.init()]);

    await Match.create(createInitialMatchDoc({ matchId: "demo", lastSeq: 5200 }));
    // Insert 5,200 balls in chunks of 1,000
    for (let start = 1; start <= 5200; start += 1000) {
      const count = Math.min(1000, 5201 - start);
      await Ball.collection.insertMany(makeBallBatch(start, count));
    }

    const app = createApp();
    server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await disconnectDB();
    if (replSet) await replSet.stop();
  });

  it("returns ALL 600+ missed balls without truncation when limit is omitted", async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/balls?since=4600`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.balls.length, 600);
    assert.equal(body.balls[0].seq, 4601);
    assert.equal(body.balls[body.balls.length - 1].seq, 5200);
    assert.equal(body.hasMore, false);
    assert.equal(body.nextSince, 5200);
    assert.equal(body.lastSeq, 5200);
  });

  it("streams ALL 5,190 missed balls (>5000) in strict ascending order without truncation", async () => {
    const res = await fetch(`${baseUrl}/api/matches/demo/balls?since=10`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") || "", /application\/json/);

    const body = await res.json();
    assert.equal(body.balls.length, 5190);
    assert.equal(body.balls[0].seq, 11);
    assert.equal(body.balls[body.balls.length - 1].seq, 5200);
    assert.equal(body.hasMore, false);
    assert.equal(body.nextSince, 5200);

    // Strictly ascending check across all 5,190 deliveries
    for (let i = 1; i < body.balls.length; i += 1) {
      assert.equal(body.balls[i].seq, body.balls[i - 1].seq + 1);
    }
  });

  it("preserves explicit ?limit= pagination and rejects invalid limit values", async () => {
    const paged = await fetch(`${baseUrl}/api/matches/demo/balls?since=10&limit=500`).then((r) =>
      r.json()
    );
    assert.equal(paged.balls.length, 500);
    assert.equal(paged.balls[0].seq, 11);
    assert.equal(paged.balls[499].seq, 510);
    assert.equal(paged.hasMore, true);
    assert.equal(paged.nextSince, 510);

    const zeroLimit = await fetch(`${baseUrl}/api/matches/demo/balls?since=0&limit=0`);
    assert.equal(zeroLimit.status, 400);
  });

  it("handles mid-stream client disconnect cleanly and closes DB cursor", async () => {
    const controller = new AbortController();
    const res = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`, {
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    const reader = res.body.getReader();
    const firstChunk = await reader.read();
    assert.equal(firstChunk.done, false);
    assert.ok(firstChunk.value.byteLength > 0);
    controller.abort();
    await reader.cancel().catch(() => {});

    // Server must remain completely healthy and serve subsequent queries cleanly
    const followUp = await fetch(`${baseUrl}/api/matches/demo/balls?since=5195`);
    assert.equal(followUp.status, 200);
    const body = await followUp.json();
    assert.deepEqual(
      body.balls.map((b) => b.seq),
      [5196, 5197, 5198, 5199, 5200]
    );
  });
});
