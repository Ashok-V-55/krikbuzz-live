process.env.NODE_ENV = "test";

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app.js";
import { getEnvConfig } from "../src/config/env.js";
import { connectDB, disconnectDB } from "../src/db/connection.js";
import { requireAuth } from "../src/middleware/auth.js";
import { requireRole } from "../src/middleware/requireRole.js";
import { errorHandler } from "../src/middleware/errorHandler.js";
import { User } from "../src/models/User.js";

async function resolveMongoUri() {
  if (process.env.TEST_MONGODB_URI) {
    return { uri: process.env.TEST_MONGODB_URI, stop: async () => {} };
  }
  // Never fall back to MONGODB_URI — keeps automated tests strictly isolated from live databases!
  const { MongoMemoryServer } = await import("mongodb-memory-server");
  const mongod = await MongoMemoryServer.create();
  return { uri: mongod.getUri(), stop: () => mongod.stop() };
}

describe("Phase 1 API — Health, Authentication & Role Enforcement", () => {
  let stopMongo = async () => {};
  let server;
  let baseUrl;
  let config;

  before(async () => {
    config = getEnvConfig();
    const mongo = await resolveMongoUri();
    stopMongo = mongo.stop;
    await connectDB(mongo.uri);
    await User.init();

    // Build app plus a test-only admin-protected route to verify requireRole("admin")
    const app = createApp();
    // Insert test route before 404 handler by creating a small wrapper app
    const express = (await import("express")).default;
    const wrapper = express();
    wrapper.get("/api/_test/admin-only", requireAuth, requireRole("admin"), (req, res) => {
      res.status(200).json({ ok: true, role: req.user.role });
    });
    wrapper.use(app);
    wrapper.use(errorHandler);

    server = wrapper.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  beforeEach(async () => {
    await User.deleteMany({});
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await disconnectDB();
    await stopMongo();
  });

  it("GET /api/health returns 200 { status: 'ok' } when connected", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { status: "ok" });
  });

  it("POST /api/auth/signup creates a fan user with bcrypt-hashed password", async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "Fan.One@Example.com",
        password: "StrongPassword123!",
        name: "Fan One",
      }),
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.ok(typeof body.token === "string" && body.token.length > 20);
    assert.equal(body.user.email, "fan.one@example.com");
    assert.equal(body.user.name, "Fan One");
    assert.equal(body.user.role, "fan");
    assert.equal(body.user.passwordHash, undefined);

    const stored = await User.findById(body.user.id).select("+passwordHash");
    assert.ok(stored.passwordHash.startsWith("$2"));
    assert.notEqual(stored.passwordHash, "StrongPassword123!");
    assert.equal(await bcrypt.compare("StrongPassword123!", stored.passwordHash), true);
  });

  it("POST /api/auth/signup prevents privilege escalation (role: 'admin' forced to 'fan')", async () => {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "attacker@example.com",
        password: "Password123!",
        name: "Sneaky User",
        role: "admin",
      }),
    });

    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.user.role, "fan");

    const decoded = jwt.verify(body.token, config.jwtSecret);
    assert.equal(decoded.role, "fan");

    const stored = await User.findById(body.user.id);
    assert.equal(stored.role, "fan");
  });

  it("POST /api/auth/signup returns 409 on duplicate email (case-insensitive)", async () => {
    const payload = {
      email: "dup@example.com",
      password: "Password123!",
      name: "First User",
    };
    const first = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);

    const second = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, email: "DUP@EXAMPLE.COM", name: "Second User" }),
    });
    assert.equal(second.status, 409);
  });

  it("POST /api/auth/signup validates email, password length, and name length", async () => {
    const cases = [
      { email: "not-an-email", password: "Password123!", name: "Valid" },
      { email: "ok@example.com", password: "short", name: "Valid" },
      { email: "ok@example.com", password: "Password123!", name: "A" },
      { email: 123, password: "Password123!", name: "Valid" },
    ];
    for (const c of cases) {
      const res = await fetch(`${baseUrl}/api/auth/signup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(c),
      });
      assert.equal(res.status, 400);
    }
  });

  it("POST /api/auth/login authenticates valid creds and returns generic 401 on failures", async () => {
    await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "player@example.com",
        password: "CorrectPassword123!",
        name: "Player",
      }),
    });

    const ok = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "PLAYER@example.com", password: "CorrectPassword123!" }),
    });
    assert.equal(ok.status, 200);
    const okBody = await ok.json();
    assert.ok(okBody.token);
    assert.equal(okBody.user.email, "player@example.com");

    const wrongPw = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "player@example.com", password: "WrongPassword!" }),
    });
    assert.equal(wrongPw.status, 401);
    const wrongPwBody = await wrongPw.json();

    const unknown = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "nobody@example.com", password: "WrongPassword!" }),
    });
    assert.equal(unknown.status, 401);
    const unknownBody = await unknown.json();
    assert.equal(wrongPwBody.error, unknownBody.error);
  });

  it("GET /api/auth/me enforces valid Bearer JWT and rejects deleted users", async () => {
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "me@example.com",
        password: "Password123!",
        name: "Me User",
      }),
    });
    const { token, user } = await signupRes.json();

    const valid = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(valid.status, 200);
    assert.equal((await valid.json()).user.id, user.id);

    const missing = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(missing.status, 401);

    const tampered = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}tamper` },
    });
    assert.equal(tampered.status, 401);

    const expired = jwt.sign({ sub: user.id, role: "fan" }, config.jwtSecret, {
      algorithm: "HS256",
      expiresIn: -10,
    });
    const expiredRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${expired}` },
    });
    assert.equal(expiredRes.status, 401);

    await User.findByIdAndDelete(user.id);
    const deletedRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(deletedRes.status, 401);
  });

  it("Server-side role enforcement returns 401 unauth, 403 fan, and 200 admin", async () => {
    const unauth = await fetch(`${baseUrl}/api/_test/admin-only`);
    assert.equal(unauth.status, 401);

    const fanRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "fan@example.com",
        password: "Password123!",
        name: "Regular Fan",
      }),
    });
    const fanToken = (await fanRes.json()).token;

    const fanForbidden = await fetch(`${baseUrl}/api/_test/admin-only`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(fanForbidden.status, 403);

    const adminHash = await bcrypt.hash("AdminStrongPass123!", config.bcryptRounds);
    await User.create({
      email: "admin@example.com",
      passwordHash: adminHash,
      name: "Admin",
      role: "admin",
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@example.com", password: "AdminStrongPass123!" }),
    });
    const adminToken = (await loginRes.json()).token;

    const adminAllowed = await fetch(`${baseUrl}/api/_test/admin-only`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminAllowed.status, 200);
    assert.deepEqual(await adminAllowed.json(), { ok: true, role: "admin" });
  });

  it("Malformed JSON returns 400 and unknown route returns 404", async () => {
    const badJson = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad-json",
    });
    assert.equal(badJson.status, 400);

    const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFound.status, 404);
  });

  it("GET /api/health returns 503 when MongoDB is disconnected", async () => {
    await disconnectDB();
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.status, "degraded");
  });
});
