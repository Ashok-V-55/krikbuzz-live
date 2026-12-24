import { AppError } from "../../utils/errors.js";
import { estimateTokens, QuotaGuard } from "../quotaGuard.js";

const DEFAULT_GEMINI_FAST = "gemma-4-26b-a4b-it";
const DEFAULT_GEMINI_QA = "gemini-3.5-flash-lite";

function parseRetryDelayMs(res, errorText) {
  const header = res.headers?.get?.("retry-after");
  if (header && /^\d+$/.test(header.trim())) {
    return Number.parseInt(header.trim(), 10) * 1000;
  }
  const match = String(errorText || "").match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
  if (match) {
    return Math.ceil(Number(match[1]) * 1000);
  }
  return 0;
}

export function createGeminiProvider({
  apiKey,
  modelFast,
  modelQa,
  fallbackModels = [],
  quotaGuard = new QuotaGuard(),
}) {
  const fastModel = modelFast || DEFAULT_GEMINI_FAST;
  const qaModel = modelQa || DEFAULT_GEMINI_QA;
  const chainExtras = (Array.isArray(fallbackModels) ? fallbackModels : [])
    .map((m) => String(m || "").trim())
    .filter(Boolean);

  function buildCandidateModels(purpose) {
    const first = purpose === "qa" ? qaModel : fastModel;
    const raw =
      purpose === "qa"
        ? [first, fastModel, ...chainExtras]
        : [first, ...chainExtras, qaModel];
    return [...new Set(raw.filter(Boolean))];
  }

  return {
    name: "gemini",
    isConfigured: Boolean(apiKey),
    getQuotaSnapshot: () => quotaGuard.getSnapshot(),
    async generateText({
      purpose = "fast",
      priority = purpose === "qa" ? "p1" : "p3",
      systemPrompt,
      userPrompt,
      maxTokens = 256,
      temperature = 0.2,
      jsonMode = false,
      timeoutMs = 8000,
    }) {
      if (!apiKey) {
        throw new AppError(503, "Gemini API key is not configured.", "AI_UNAVAILABLE");
      }

      const candidates = buildCandidateModels(purpose);
      const estTokens =
        estimateTokens(systemPrompt || "") + estimateTokens(userPrompt || "") + Math.min(maxTokens, 512);

      let lastErr = null;

      for (const model of candidates) {
        const allowance = await quotaGuard.tryAcquireDistributedSlot(model, {
          estimatedTokens: estTokens,
          priority,
        });
        if (!allowance.ok) {
          lastErr = new AppError(
            allowance.reason === "rpm_limit" || allowance.reason === "tpm_limit" ? 429 : 503,
            `Model ${model} skipped (${allowance.reason}).`,
            allowance.reason === "rpm_limit" || allowance.reason === "tpm_limit"
              ? "AI_RATE_LIMITED"
              : "AI_COOLDOWN"
          );
          lastErr.retryable = true;
          lastErr.waitMs = allowance.waitMs || 2000;
          continue;
        }

        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`;

        const generationConfig = {
          temperature,
          maxOutputTokens: maxTokens,
        };
        if (jsonMode) {
          generationConfig.responseMimeType = "application/json";
        }

        const controller = new AbortController();
        // Shorter per-model timeout when fallback models remain so user-facing requests stay snappy
        const perModelTimeout = candidates.length > 1 ? Math.min(timeoutMs, 6500) : timeoutMs;
        const timer = setTimeout(() => controller.abort(), perModelTimeout);

        try {
          const res = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              systemInstruction: systemPrompt
                ? { parts: [{ text: systemPrompt }] }
                : undefined,
              contents: [{ role: "user", parts: [{ text: userPrompt }] }],
              generationConfig,
            }),
          });

          if (!res.ok) {
            const errBody = await res.text().catch(() => "");
            const retryAfterMs = parseRetryDelayMs(res, errBody);
            quotaGuard.recordOutcome(model, { status: res.status, retryAfterMs });

            const retryable = res.status === 429 || res.status === 503 || res.status >= 500;
            lastErr = new AppError(
              res.status === 429 ? 429 : 503,
              `Model ${model} returned HTTP ${res.status}.`,
              res.status === 429 ? "AI_RATE_LIMITED" : "AI_PROVIDER_ERROR"
            );
            lastErr.retryable = retryable;
            lastErr.upstreamStatus = res.status;
            lastErr.waitMs = retryAfterMs;
            if (retryable) continue;
            throw lastErr;
          }

          const data = await res.json();
          const actualTokens = data?.usageMetadata?.totalTokenCount || null;
          quotaGuard.recordOutcome(model, { status: 200, actualTokens });

          const parts = data?.candidates?.[0]?.content?.parts || [];
          // Filter out any thinking parts (`thought: true`) so JSON/text output stays pure
          const text = parts
            .filter((p) => p && p.thought !== true && typeof p.text === "string")
            .map((p) => p.text)
            .join("")
            .trim();

          if (!text) {
            lastErr = new AppError(
              503,
              `Model ${model} returned an empty response.`,
              "AI_EMPTY_RESPONSE"
            );
            lastErr.retryable = true;
            continue;
          }

          return { text, provider: "gemini", model };
        } catch (err) {
          if (err instanceof AppError && !err.retryable) throw err;
          if (!(err instanceof AppError)) {
            const isAbort = err?.name === "AbortError";
            quotaGuard.recordOutcome(model, { status: 503, retryAfterMs: 45_000 });
            lastErr = new AppError(
              503,
              isAbort ? `Model ${model} timed out.` : `Model ${model} request failed.`,
              isAbort ? "AI_TIMEOUT" : "AI_NETWORK_ERROR"
            );
            lastErr.retryable = true;
          }
          continue;
        } finally {
          clearTimeout(timer);
        }
      }

      throw (
        lastErr ||
        new AppError(503, "All configured AI models are temporarily unavailable.", "AI_UNAVAILABLE")
      );
    },
  };
}
