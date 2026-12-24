import assert from "node:assert/strict";
import { describe, it } from "node:test";
import express from "express";
import { hasForbiddenMongoKeys, rejectNoSqlInjection } from "../src/middleware/validate.js";
import { createRateLimiter } from "../src/middleware/rateLimit.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { parseBearerToken } from "../src/middleware/auth.js";
import { withTransaction } from "../src/db/withTransaction.js";
import { getEnvConfig } from "../src/config/env.js";

describe("Validation, NoSQL injection guard, Bearer parser & rate limiter (no DB required)", () => {
  it("detects forbidden MongoDB operator, dotted, and prototype keys", () => {
    assert.equal(hasForbiddenMongoKeys({ email: "a@b.com" }), false);
    assert.equal(hasForbiddenMongoKeys({ email: { $gt: "" } }), true);
    assert.equal(hasForbiddenMongoKeys([{ $ne: null }]), true);
    assert.equal(hasForbiddenMongoKeys({ "user.role": "admin" }), true);
    assert.equal(hasForbiddenMongoKeys(JSON.parse('{"__proto__":{"polluted":true}}')), true);
    assert.equal(hasForbiddenMongoKeys({ nested: { constructor: {} } }), true);
  });

  it("rejects NoSQL injection payloads with HTTP 400", async () => {
    const app = express();
    app.use(express.json());
    app.use(rejectNoSqlInjection);
    app.post("/echo", (req, res) => res.json({ ok: true, body: req.body }));
    app.use(errorHandler);

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();

    try {
      const badBody = await fetch(`http://127.0.0.1:${port}/echo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: { $ne: "" }, password: "password123" }),
      });
      assert.equal(badBody.status, 400);

      const badQuery = await fetch(`http://127.0.0.1:${port}/echo?filter[$gt]=0`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ok: true }),
      });
      assert.equal(badQuery.status, 400);
    } finally {
      server.close();
    }
  });

  it("parses Bearer tokens strictly", () => {
    assert.equal(parseBearerToken(undefined), null);
    assert.equal(parseBearerToken(""), null);
    assert.equal(parseBearerToken("Basic abc"), undefined);
    assert.equal(parseBearerToken("Bearer"), undefined);
    assert.equal(parseBearerToken("Bearer a b"), undefined);
    assert.equal(parseBearerToken("Bearer tok123"), "tok123");
  });

  it("rate limiter allows up to max requests then returns 429 with Retry-After", async () => {
    const app = express();
    app.get(
      "/limited",
      createRateLimiter({ windowMs: 10_000, max: 3, keyFn: () => "test-client" }),
      (_req, res) => res.json({ ok: true })
    );
    app.use(errorHandler);

    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address();

    try {
      for (let i = 0; i < 3; i += 1) {
        const res = await fetch(`http://127.0.0.1:${port}/limited`);
        assert.equal(res.status, 200);
      }
      const blocked = await fetch(`http://127.0.0.1:${port}/limited`);
      assert.equal(blocked.status, 429);
      assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
    } finally {
      server.close();
    }
  });

  it("refuses non-transactional fallback when NODE_ENV=production", async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevJwt = process.env.JWT_SECRET;
    const prevMongo = process.env.MONGODB_URI;
    process.env.NODE_ENV = "production";
    process.env.JWT_SECRET = "a-real-random-prod-secret-value-at-least-32-chars-long";
    process.env.MONGODB_URI = "mongodb+srv://user:pass@cluster0.example.net/db";
    try {
      await assert.rejects(
        () => withTransaction(async () => "should-not-run"),
        (err) => err.statusCode === 503 && err.code === "TRANSACTIONS_REQUIRED"
      );
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      if (prevJwt === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = prevJwt;
      if (prevMongo === undefined) delete process.env.MONGODB_URI;
      else process.env.MONGODB_URI = prevMongo;
    }
  });

  it("rejects placeholder JWT_SECRET, missing MONGODB_URI, and missing AI_API_KEY in production", () => {
    const snap = {
      NODE_ENV: process.env.NODE_ENV,
      JWT_SECRET: process.env.JWT_SECRET,
      MONGODB_URI: process.env.MONGODB_URI,
      AI_PROVIDER: process.env.AI_PROVIDER,
      AI_API_KEY: process.env.AI_API_KEY,
    };
    try {
      process.env.NODE_ENV = "production";
      process.env.MONGODB_URI = "mongodb+srv://user:pass@cluster0.example.net/db";
      process.env.JWT_SECRET = "replace-with-a-strong-random-secret-at-least-32-characters-long";
      assert.throws(() => getEnvConfig(), /JWT_SECRET/);

      process.env.JWT_SECRET = "k9X2vL7mQ4pR8tW1yB6nZ3cF5hJ0dS9gA2eU4iO6q";
      process.env.MONGODB_URI = "mongodb+srv://<username>:<password>@<cluster>.mongodb.net/db";
      assert.throws(() => getEnvConfig(), /MONGODB_URI/);

      process.env.MONGODB_URI = "mongodb+srv://user:pass@cluster0.example.net/db";
      process.env.AI_PROVIDER = "gemini";
      process.env.AI_API_KEY = "";
      assert.throws(() => getEnvConfig(), /AI_API_KEY/);

      process.env.AI_PROVIDER = "disabled";
      const cfg = getEnvConfig();
      assert.equal(cfg.trustProxy, 1);
    } finally {
      for (const [k, v] of Object.entries(snap)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
