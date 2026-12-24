import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(__dirname, "..", "..");
const repoRoot = path.resolve(serverRoot, "..");

// Load root `.env` first, then optional `server/.env` without overriding explicit env vars.
// NEVER auto-load real `.env` during automated tests so tests stay hermetically isolated!
if (process.env.NODE_ENV !== "test") {
  dotenv.config({ path: path.join(repoRoot, ".env") });
  dotenv.config({ path: path.join(serverRoot, ".env") });
}

let cachedEphemeralTestSecret = null;

export function getEnvConfig() {
  const nodeEnv = process.env.NODE_ENV || "development";
  const isProd = nodeEnv === "production";
  const isTest = nodeEnv === "test";

  const port = Number.parseInt(process.env.PORT || "4000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value: "${process.env.PORT}"`);
  }

  let jwtSecret = process.env.JWT_SECRET || "";
  const isPlaceholderSecret = /replace-with-a-strong|changeme|example/i.test(jwtSecret);
  if (!jwtSecret || (isProd && isPlaceholderSecret)) {
    if (isTest) {
      if (!cachedEphemeralTestSecret) {
        cachedEphemeralTestSecret = crypto.randomBytes(48).toString("base64url");
      }
      jwtSecret = cachedEphemeralTestSecret;
    } else if (isProd) {
      throw new Error("A strong non-placeholder JWT_SECRET (>= 32 chars) is required in production.");
    } else {
      throw new Error(
        "JWT_SECRET environment variable is required. Copy .env.example to .env and set a strong secret (>= 32 chars)."
      );
    }
  } else if (jwtSecret.length < 32 && !isTest) {
    throw new Error("JWT_SECRET must be at least 32 characters long.");
  }

  const mongoUri = process.env.MONGODB_URI || "";
  if (isProd && (!mongoUri || /<username>|<password>|<cluster>/i.test(mongoUri))) {
    throw new Error("A valid non-placeholder MONGODB_URI is required in production.");
  }

  const bcryptRounds = Number.parseInt(process.env.BCRYPT_ROUNDS || (isTest ? "4" : "10"), 10);
  if (!Number.isInteger(bcryptRounds) || bcryptRounds < 4 || bcryptRounds > 15) {
    throw new Error(`Invalid BCRYPT_ROUNDS value: "${process.env.BCRYPT_ROUNDS}"`);
  }

  const clientOrigins = (process.env.CLIENT_ORIGIN || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const demoIntervalMs = Number.parseInt(process.env.DEMO_MATCH_INTERVAL_MS || "2900", 10);
  if (!Number.isInteger(demoIntervalMs) || demoIntervalMs < 200 || demoIntervalMs > 3000) {
    throw new Error(
      `Invalid DEMO_MATCH_INTERVAL_MS "${process.env.DEMO_MATCH_INTERVAL_MS}". Must be between 200 and 3000 ms.`
    );
  }

  const aiProvider = (process.env.AI_PROVIDER || "disabled").trim().toLowerCase();
  const validProviders = new Set(["gemini", "groq", "openrouter", "openai_compat", "disabled"]);
  if (!validProviders.has(aiProvider)) {
    throw new Error(
      `Invalid AI_PROVIDER "${process.env.AI_PROVIDER}". Expected gemini, groq, openrouter, openai_compat, or disabled.`
    );
  }

  const aiCommentaryMode = (process.env.AI_COMMENTARY_MODE || "every_ball").trim().toLowerCase();
  const aiApiKey = process.env.AI_API_KEY || "";
  if (aiProvider !== "disabled" && !aiApiKey && isProd) {
    throw new Error(`AI_API_KEY is required when AI_PROVIDER="${aiProvider}" in production.`);
  }

  const trustProxyRaw = process.env.TRUST_PROXY;
  const trustProxy =
    trustProxyRaw !== undefined && trustProxyRaw !== ""
      ? trustProxyRaw === "true"
        ? 1
        : Number.isInteger(Number(trustProxyRaw))
        ? Number(trustProxyRaw)
        : trustProxyRaw
      : isProd
      ? 1
      : false;

  const aiFallbackModels = (process.env.AI_FALLBACK_MODELS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  return {
    nodeEnv,
    isProd,
    isTest,
    port,
    trustProxy,
    mongoUri,
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
    bcryptRounds,
    demoIntervalMs,
    redisUrl: (process.env.REDIS_URL || "").trim(),
    vapid: {
      publicKey: (process.env.VAPID_PUBLIC_KEY || "").trim(),
      privateKey: (process.env.VAPID_PRIVATE_KEY || "").trim(),
      subject: (process.env.VAPID_SUBJECT || "mailto:admin@krikbuzz-live.example").trim(),
    },
    ai: {
      provider: aiProvider,
      apiKey: aiApiKey,
      modelFast: process.env.AI_MODEL_FAST || "",
      modelQa: process.env.AI_MODEL_QA || "",
      fallbackModels: aiFallbackModels,
      baseUrl: process.env.AI_BASE_URL || "",
      commentaryMode: aiCommentaryMode === "active_only" ? "active_only" : "every_ball",
      fallbackProvider: (process.env.AI_FALLBACK_PROVIDER || "").trim().toLowerCase(),
      fallbackApiKey: process.env.AI_FALLBACK_API_KEY || "",
      fallbackModel: process.env.AI_FALLBACK_MODEL || "",
      fallbackModelFast: process.env.AI_FALLBACK_MODEL_FAST || "",
      fallbackModelQa: process.env.AI_FALLBACK_MODEL_QA || "",
    },
    clientOrigins,
    clientDistDir: path.join(repoRoot, "client", "dist"),
  };
}
