process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { generateVAPIDKeys } from "web-push";
import { createApp } from "../src/app.js";
import { connectDB, disconnectDB } from "../src/db/connection.js";
import { PushDeliveryLog } from "../src/models/PushDeliveryLog.js";
import { PushSubscription } from "../src/models/PushSubscription.js";
import {
  buildWicketPayload,
  createPushService,
  validatePushSubscription,
} from "../src/services/pushService.js";

const VALID_P256DH = "BOr4L8n-5J9K2m3N4p5Q6r7S8t9U0v1W2x3Y4z5A6b7C8d9E0f1G2h3I4j5K6l7M8n9O0p1Q2r3S4t5U6v7W8xY";
const VALID_AUTH = "aBcDeFgHiJkLmNoP1234";

function makeSub(endpoint) {
  return {
    endpoint,
    keys: { p256dh: VALID_P256DH, auth: VALID_AUTH },
  };
}

describe("Phase 16 — B1 Wicket Push Notifications (SSRF, Lifecycle, Idempotency & Pruning)", () => {
  let replSet;
  let server;
  let baseUrl;
  let pushService;
  let sentCalls;
  let testVapid;

  before(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await connectDB(replSet.getUri());
    await Promise.all([PushSubscription.init(), PushDeliveryLog.init()]);

    testVapid = generateVAPIDKeys();
    sentCalls = [];
    pushService = createPushService({
      vapid: { ...testVapid, subject: "mailto:test@example.com" },
      instanceId: "test-inst-A",
      sender: async (sub, payloadStr) => {
        sentCalls.push({ endpoint: sub.endpoint, payload: JSON.parse(payloadStr) });
      },
    });

    const app = createApp({ pushService });
    server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(async () => {
    sentCalls = [];
    await Promise.all([PushSubscription.deleteMany({}), PushDeliveryLog.deleteMany({})]);
  });

  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    await disconnectDB();
    await replSet.stop();
  });

  it("blocks malicious/SSRF subscription URLs and accepts only approved HTTPS push hosts", () => {
    const blocked = [
      "http://fcm.googleapis.com/fcm/send/abc1234567890",
      "https://localhost/push/abc1234567890",
      "https://127.0.0.1/push/abc1234567890",
      "https://169.254.169.254/latest/meta-data/",
      "https://evil.example.com/fcm/send/abc1234567890",
      "https://user:pass@fcm.googleapis.com/fcm/send/abc1234567890",
      "https://fcm.googleapis.com:8443/fcm/send/abc1234567890",
      "https://not-fcm.googleapis.com/fcm/send/abc1234567890",
    ];
    for (const url of blocked) {
      assert.throws(() => validatePushSubscription(makeSub(url)), `Should reject ${url}`);
    }

    const allowed = [
      "https://fcm.googleapis.com/fcm/send/sample-token-12345",
      "https://updates.push.services.mozilla.com/wpush/v2/sample-token",
      "https://wns2-bn3p.notify.windows.com/w/?token=sample123456",
      "https://web.push.apple.com/sample-token-12345",
    ];
    for (const url of allowed) {
      const clean = validatePushSubscription(makeSub(url));
      assert.equal(clean.endpoint, url);
      assert.equal(clean.endpointHash.length, 64);
    }
  });

  it("returns ONLY public VAPID key (never private key) and supports subscribe/unsubscribe + rate limit", async () => {
    const keyRes = await fetch(`${baseUrl}/api/push/public-key`).then((r) => r.json());
    assert.equal(keyRes.enabled, true);
    assert.equal(keyRes.publicKey, testVapid.publicKey);
    assert.equal("privateKey" in keyRes, false);

    const endpoint = "https://fcm.googleapis.com/fcm/send/sub-lifecycle-12345";
    const subRes = await fetch(`${baseUrl}/api/matches/demo/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: makeSub(endpoint) }),
    });
    assert.equal(subRes.status, 201);
    assert.equal(await PushSubscription.countDocuments({}), 1);

    // Duplicate subscribe upserts cleanly (no duplicate rows)
    const dupRes = await fetch(`${baseUrl}/api/matches/demo/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: makeSub(endpoint) }),
    });
    assert.equal(dupRes.status, 201);
    assert.equal(await PushSubscription.countDocuments({}), 1);

    // SSRF attempt blocked over HTTP with 400
    const badRes = await fetch(`${baseUrl}/api/matches/demo/push/subscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: makeSub("https://169.254.169.254/latest/meta-data/") }),
    });
    assert.equal(badRes.status, 400);

    // Unsubscribe removes subscription
    const unsubRes = await fetch(`${baseUrl}/api/matches/demo/push/unsubscribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint }),
    });
    assert.equal(unsubRes.status, 200);
    assert.equal(await PushSubscription.countDocuments({}), 0);
  });

  it("enforces distributed wicket idempotency across 2 instances (zero duplicate pushes) & prunes 410 expired subs", async () => {
    const aliveEp = "https://fcm.googleapis.com/fcm/send/alive-token-12345";
    const expiredEp = "https://updates.push.services.mozilla.com/wpush/v2/expired-12345";
    await pushService.subscribe({ matchId: "demo", subscription: makeSub(aliveEp) });
    await pushService.subscribe({ matchId: "demo", subscription: makeSub(expiredEp) });

    const delivered = [];
    const sharedSender = async (sub, payloadStr) => {
      if (sub.endpoint === expiredEp) {
        const err = new Error("Gone");
        err.statusCode = 410;
        throw err;
      }
      delivered.push({ endpoint: sub.endpoint, payload: JSON.parse(payloadStr) });
    };

    const instA = createPushService({ instanceId: "inst-A", sender: sharedSender });
    const instB = createPushService({ instanceId: "inst-B", sender: sharedSender });

    const wicketBall = {
      matchId: "demo",
      cycle: 1,
      seq: 55,
      innings: 1,
      overLabel: "8.4",
      isWicket: true,
      wicketType: "bowled",
      batterName: "R. Verma",
      bowlerName: "L. Das",
      scoreAfter: { runs: 72, wickets: 2, overs: "8.4" },
    };

    const [rA, rB] = await Promise.all([
      instA.notifyWicket(wicketBall),
      instB.notifyWicket(wicketBall),
    ]);

    // Exactly ONE instance claimed the wicket; alive received 1 push; expired 410 was pruned!
    assert.equal(delivered.length, 1);
    assert.equal(delivered[0].endpoint, aliveEp);
    assert.match(delivered[0].payload.title, /WICKET! R\. Verma \(bowled\)/);
    assert.match(delivered[0].payload.body, /72\/2 \(8\.4 ov\)/);
    assert.equal(await PushSubscription.countDocuments({ endpoint: expiredEp }), 0);
    assert.equal(await PushSubscription.countDocuments({ endpoint: aliveEp }), 1);

    const skippedCount = [rA, rB].filter((r) => r.skipped && r.reason === "duplicate_wicket").length;
    assert.equal(skippedCount, 1);

    // Non-wicket ball is ignored
    const nonWicket = await instA.notifyWicket({ ...wicketBall, seq: 56, isWicket: false });
    assert.equal(nonWicket.skipped, true);
    assert.equal(delivered.length, 1);

    // Payload helper sanity check
    const payload = buildWicketPayload(wicketBall, {
      inningsState: [{ battingTeamKey: "home" }],
      teams: { home: { shortName: "DEC" } },
    });
    assert.match(payload.body, /^DEC 72\/2 \(8\.4 ov\)/);
  });

  it("rate-limits subscription endpoint cleanly (HTTP 429)", async () => {
    // Ownership guard: subscription tied to userA cannot be overwritten or deleted by guest/userB
    const ownedEp = "https://fcm.googleapis.com/fcm/send/owned-by-user-a-12345";
    const userA = "507f1f77bcf86cd799439011";
    const userB = "507f1f77bcf86cd799439022";
    await pushService.subscribe({ matchId: "demo", subscription: makeSub(ownedEp), userId: userA });
    await assert.rejects(
      () => pushService.subscribe({ matchId: "demo", subscription: makeSub(ownedEp), userId: userB }),
      (err) => err.statusCode === 403
    );
    await assert.rejects(
      () => pushService.unsubscribe({ matchId: "demo", endpoint: ownedEp, userId: null }),
      (err) => err.statusCode === 403
    );
    await pushService.unsubscribe({ matchId: "demo", endpoint: ownedEp, userId: userA });
    assert.equal(await PushSubscription.countDocuments({ endpoint: ownedEp }), 0);

    // Rate-limit test (original assertion)
    const endpoint = "https://fcm.googleapis.com/fcm/send/ratelimit-token-12345";
    let saw429 = false;
    for (let i = 0; i < 12; i += 1) {
      const r = await fetch(`${baseUrl}/api/matches/demo/push/unsubscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint }),
      });
      if (r.status === 429) {
        saw429 = true;
        break;
      }
    }
    assert.equal(saw429, true);
  });
});
