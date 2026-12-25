import mongoose from "mongoose";
import { AiQuotaState } from "../models/AiQuotaState.js";

/**
 * Quota-aware per-model scheduler for free-tier limits (Google AI Studio + Groq).
 * Enforces sliding-window RPM/TPM, UTC daily RPD persisted in MongoDB (survives
 * restarts!), protected P1 reserves (so background commentary never starves
 * chat/Ask), and per-model cooldowns after HTTP 429 / 503 responses.
 */
const DEFAULT_LIMITS = {
  // Google AI Studio free tier (user dashboard)
  "gemma-4-26b-a4b-it": { rpm: 26, tpm: 14_000, rpd: 14_000, reserveForP1: 100 },
  "gemma-4-31b-it": { rpm: 26, tpm: 14_000, rpd: 14_000, reserveForP1: 100 },
  "gemini-3.5-flash-lite": { rpm: 12, tpm: 220_000, rpd: 480, reserveForP1: 120 },
  "gemini-2.5-flash-lite": { rpm: 12, tpm: 200_000, rpd: 480, reserveForP1: 100 },
  // Groq verified live x-ratelimit-* headers (free tier: 100 RPD, 8K TPM per model!)
  "openai/gpt-oss-20b": { rpm: 20, tpm: 7_000, rpd: 95, reserveForP1: 40 },
  "openai/gpt-oss-120b": { rpm: 20, tpm: 7_000, rpd: 95, reserveForP1: 40 },
  "qwen/qwen3.8-27b": { rpm: 20, tpm: 7_000, rpd: 95, reserveForP1: 40 },
  "allam-2-7b": { rpm: 20, tpm: 5_200, rpd: 95, reserveForP1: 40 },
  // Legacy Groq defaults kept for custom keys
  "llama-3.1-8b-instant": { rpm: 25, tpm: 5_500, rpd: 14_000, reserveForP1: 200 },
  "llama-3.3-70b-versatile": { rpm: 25, tpm: 10_000, rpd: 900, reserveForP1: 150 },
};

function utcDayKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export class QuotaGuard {
  constructor(customLimits = {}, { persistToDb = true } = {}) {
    this.limits = { ...DEFAULT_LIMITS, ...customLimits };
    this.persistToDb = persistToDb;
    this.state = new Map(); // model -> { reqs: number[], tokens: [{t,n}], day, dayCount, cooldownUntil, lastStatus }
  }

  _canPersist() {
    return this.persistToDb && mongoose.connection?.readyState === 1;
  }

  async hydrateFromDb() {
    if (!this._canPersist()) return 0;
    const today = utcDayKey();
    const docs = await AiQuotaState.find({ day: today }).lean();
    const now = Date.now();
    for (const doc of docs) {
      const b = this._getBucket(doc.model, now);
      b.day = doc.day;
      b.dayCount = Math.max(b.dayCount, doc.dayCount || 0);
      if (doc.cooldownUntil) {
        const untilMs = new Date(doc.cooldownUntil).getTime();
        if (untilMs > b.cooldownUntil) {
          b.cooldownUntil = untilMs;
        }
      }
      if (doc.lastStatus != null) {
        b.lastStatus = doc.lastStatus;
      }
    }
    return docs.length;
  }

  _persistIncrement(model, day) {
    if (!this._canPersist()) return;
    AiQuotaState.updateOne(
      { model, day },
      { $inc: { dayCount: 1 } },
      { upsert: true }
    ).catch(() => {
      // Never block live simulation/AI on quota telemetry write failure
    });
  }

  _persistOutcome(model, day, { status, cooldownUntil }) {
    if (!this._canPersist()) return;
    const setFields = { lastStatus: status };
    if (cooldownUntil !== undefined) {
      setFields.cooldownUntil = cooldownUntil > 0 ? new Date(cooldownUntil) : null;
    }
    AiQuotaState.updateOne({ model, day }, { $set: setFields }, { upsert: true }).catch(() => {});
  }

  _getBucket(model, now = Date.now()) {
    const day = utcDayKey(now);
    let b = this.state.get(model);
    if (!b) {
      b = {
        reqs: [],
        tokens: [],
        day,
        dayCount: 0,
        cooldownUntil: 0,
        lastStatus: null,
      };
      this.state.set(model, b);
    }
    if (b.day !== day) {
      b.day = day;
      b.dayCount = 0;
    }
    const minuteAgo = now - 60_000;
    b.reqs = b.reqs.filter((t) => t > minuteAgo);
    b.tokens = b.tokens.filter((e) => e.t > minuteAgo);
    return b;
  }

  _getLimits(model) {
    return (
      this.limits[model] || {
        rpm: 12,
        tpm: 14_000,
        rpd: 400,
        reserveForP1: 50,
      }
    );
  }

  canCall(model, { estimatedTokens = 400, priority = "p3" } = {}) {
    const now = Date.now();
    const b = this._getBucket(model, now);
    const lim = this._getLimits(model);

    if (now < b.cooldownUntil) {
      return { ok: false, reason: "cooldown", waitMs: b.cooldownUntil - now };
    }

    const rpdCap = priority === "p1" ? lim.rpd : Math.max(0, lim.rpd - lim.reserveForP1);
    if (b.dayCount >= rpdCap) {
      return { ok: false, reason: priority === "p1" ? "rpd_exhausted" : "rpd_reserved_for_p1" };
    }

    if (b.reqs.length >= lim.rpm) {
      const waitMs = Math.max(500, b.reqs[0] + 60_000 - now);
      return { ok: false, reason: "rpm_limit", waitMs };
    }

    const usedTokens = b.tokens.reduce((s, e) => s + e.n, 0);
    if (usedTokens + estimatedTokens > lim.tpm) {
      const waitMs = b.tokens.length > 0 ? Math.max(500, b.tokens[0].t + 60_000 - now) : 2000;
      return { ok: false, reason: "tpm_limit", waitMs };
    }

    return { ok: true, reason: null, waitMs: 0 };
  }

  recordAttempt(model, estimatedTokens = 400) {
    const now = Date.now();
    const b = this._getBucket(model, now);
    b.reqs.push(now);
    b.tokens.push({ t: now, n: Math.max(1, estimatedTokens) });
    b.dayCount += 1;
    this._persistIncrement(model, b.day);
  }

  /**
   * Cross-instance atomic RPD + cooldown slot reservation via MongoDB.
   * Ensures 2+ horizontally scaled instances never collectively exceed `rpdCap`
   * or ignore another instance's 429/503 cooldown.
   */
  async tryAcquireDistributedSlot(model, { estimatedTokens = 400, priority = "p3" } = {}) {
    const local = this.canCall(model, { estimatedTokens, priority });
    if (!local.ok) return local;

    if (!this._canPersist()) {
      this.recordAttempt(model, estimatedTokens);
      return { ok: true, reason: null, waitMs: 0 };
    }

    const now = new Date();
    const day = utcDayKey(now.getTime());
    const lim = this._getLimits(model);
    const rpdCap = priority === "p1" ? lim.rpd : Math.max(0, lim.rpd - lim.reserveForP1);

    try {
      const updated = await AiQuotaState.findOneAndUpdate(
        {
          model,
          day,
          dayCount: { $lt: rpdCap },
          $or: [{ cooldownUntil: null }, { cooldownUntil: { $lte: now } }],
        },
        { $inc: { dayCount: 1 } },
        { upsert: true, returnDocument: "after" }
      ).lean();

      const b = this._getBucket(model, now.getTime());
      b.reqs.push(now.getTime());
      b.tokens.push({ t: now.getTime(), n: Math.max(1, estimatedTokens) });
      b.dayCount = updated.dayCount;
      return { ok: true, reason: null, waitMs: 0 };
    } catch (err) {
      // Duplicate key when slot hit rpdCap or active cooldown prevented match
      if (err?.code === 11000) {
        const existing = await AiQuotaState.findOne({ model, day }).lean();
        if (existing) {
          const b = this._getBucket(model, now.getTime());
          b.dayCount = existing.dayCount || b.dayCount;
          if (existing.cooldownUntil && new Date(existing.cooldownUntil).getTime() > Date.now()) {
            b.cooldownUntil = new Date(existing.cooldownUntil).getTime();
            return { ok: false, reason: "cooldown", waitMs: b.cooldownUntil - Date.now() };
          }
        }
        return { ok: false, reason: priority === "p1" ? "rpd_exhausted" : "rpd_reserved_for_p1" };
      }
      // Fall back to local memory guard if Atlas momentarily blips
      this.recordAttempt(model, estimatedTokens);
      return { ok: true, reason: null, waitMs: 0 };
    }
  }

  recordOutcome(model, { status = 200, retryAfterMs = 0, actualTokens = null } = {}) {
    const now = Date.now();
    const b = this._getBucket(model, now);
    b.lastStatus = status;

    if (actualTokens && b.tokens.length > 0) {
      b.tokens[b.tokens.length - 1].n = actualTokens;
    }

    if (status === 429) {
      const wait = Math.max(15_000, Math.min(180_000, retryAfterMs || 60_000));
      b.cooldownUntil = now + wait;
      this._persistOutcome(model, b.day, { status, cooldownUntil: b.cooldownUntil });
    } else if (status === 503 || status >= 500) {
      const wait = Math.max(15_000, Math.min(120_000, retryAfterMs || 35_000));
      b.cooldownUntil = now + wait;
      // Keep dayCount conservative (no refund) so timed-out or provider-counted 5xx never underestimate usage
      this._persistOutcome(model, b.day, { status, cooldownUntil: b.cooldownUntil });
    } else if (status === 200) {
      b.cooldownUntil = 0;
      this._persistOutcome(model, b.day, { status, cooldownUntil: 0 });
    }
  }

  getSnapshot() {
    const now = Date.now();
    const out = {};
    for (const model of this.state.keys()) {
      const b = this._getBucket(model, now);
      const lim = this._getLimits(model);
      out[model] = {
        rpmUsed: b.reqs.length,
        rpmLimit: lim.rpm,
        tpmUsed: b.tokens.reduce((s, e) => s + e.n, 0),
        tpmLimit: lim.tpm,
        rpdUsed: b.dayCount,
        rpdLimit: lim.rpd,
        coolingDown: now < b.cooldownUntil,
        cooldownSec: now < b.cooldownUntil ? Math.ceil((b.cooldownUntil - now) / 1000) : 0,
        lastStatus: b.lastStatus,
      };
    }
    return out;
  }
}

export function estimateTokens(text = "") {
  return Math.max(16, Math.ceil(String(text).length / 3.5));
}
