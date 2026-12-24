import { AppError } from "../../utils/errors.js";
import { estimateTokens, QuotaGuard } from "../quotaGuard.js";

const PROVIDER_DEFAULTS = {
  groq: {
    baseUrl: "https://api.groq.com/openai/v1",
    fastModel: "openai/gpt-oss-20b",
    qaModel: "openai/gpt-oss-120b",
  },
  openrouter: {
    baseUrl: "https://openrouter.ai/api/v1",
    fastModel: "google/gemini-2.5-flash-lite",
    qaModel: "google/gemini-2.5-flash-lite",
  },
  openai_compat: {
    baseUrl: "https://api.openai.com/v1",
    fastModel: "gpt-4o-mini",
    qaModel: "gpt-4o-mini",
  },
};

function parseRetryAfterMs(res) {
  const header = res.headers?.get?.("retry-after");
  if (!header) return 0;
  const trimmed = header.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return Math.ceil(Number(trimmed) * 1000);
  }
  return 0;
}

export function createOpenAiCompatProvider({
  providerName = "openai_compat",
  apiKey,
  baseUrl,
  modelFast,
  modelQa,
  quotaGuard = new QuotaGuard(),
}) {
  const defaults = PROVIDER_DEFAULTS[providerName] || PROVIDER_DEFAULTS.openai_compat;
  const resolvedBaseUrl = (baseUrl || defaults.baseUrl).replace(/\/+$/, "");
  const fastModel = modelFast || defaults.fastModel;
  const qaModel = modelQa || defaults.qaModel;

  return {
    name: providerName,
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
        throw new AppError(503, `${providerName} API key is not configured.`, "AI_UNAVAILABLE");
      }

      const model = purpose === "qa" ? qaModel : fastModel;
      const estTokens =
        estimateTokens(systemPrompt || "") + estimateTokens(userPrompt || "") + Math.min(maxTokens, 512);

      const allowance = await quotaGuard.tryAcquireDistributedSlot(model, {
        estimatedTokens: estTokens,
        priority,
      });
      if (!allowance.ok) {
        const err = new AppError(
          allowance.reason === "rpm_limit" || allowance.reason === "tpm_limit" ? 429 : 503,
          `${providerName} model ${model} skipped (${allowance.reason}).`,
          allowance.reason === "rpm_limit" || allowance.reason === "tpm_limit"
            ? "AI_RATE_LIMITED"
            : "AI_COOLDOWN"
        );
        err.retryable = true;
        err.waitMs = allowance.waitMs || 2000;
        throw err;
      }

      const messages = [];
      if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
      messages.push({ role: "user", content: userPrompt });

      const payload = {
        model,
        messages,
        max_tokens: /gpt-oss/i.test(model) ? Math.max(maxTokens, 450) : maxTokens,
        temperature,
      };
      if (/gpt-oss/i.test(model)) {
        // Keep reasoning overhead compact on Groq reasoning models so JSON never truncates
        payload.reasoning_effort = "low";
      }
      if (jsonMode) {
        payload.response_format = { type: "json_object" };
      }

      const headers = {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      };
      if (providerName === "openrouter") {
        headers["X-Title"] = "Krikbuzz Live";
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(`${resolvedBaseUrl}/chat/completions`, {
          method: "POST",
          headers,
          signal: controller.signal,
          body: JSON.stringify(payload),
        });

        if (!res.ok) {
          const status = res.status;
          const retryAfterMs = parseRetryAfterMs(res);
          quotaGuard.recordOutcome(model, { status, retryAfterMs });
          const retryable = status === 429 || status === 503 || status >= 500;
          const err = new AppError(
            status === 429 ? 429 : 503,
            `${providerName} provider returned HTTP ${status}.`,
            status === 429 ? "AI_RATE_LIMITED" : "AI_PROVIDER_ERROR"
          );
          err.retryable = retryable;
          err.upstreamStatus = status;
          err.waitMs = retryAfterMs;
          throw err;
        }

        const data = await res.json();
        const actualTokens = data?.usage?.total_tokens || null;
        quotaGuard.recordOutcome(model, { status: 200, actualTokens });

        const text = (data?.choices?.[0]?.message?.content || "").trim();
        if (!text) {
          const err = new AppError(
            503,
            `${providerName} returned an empty response.`,
            "AI_EMPTY_RESPONSE"
          );
          err.retryable = true;
          throw err;
        }

        return { text, provider: providerName, model };
      } catch (err) {
        if (err instanceof AppError) throw err;
        const isAbort = err?.name === "AbortError";
        quotaGuard.recordOutcome(model, { status: 503, retryAfterMs: 45_000 });
        const wrapped = new AppError(
          503,
          isAbort ? `${providerName} request timed out.` : `${providerName} request failed.`,
          isAbort ? "AI_TIMEOUT" : "AI_NETWORK_ERROR"
        );
        wrapped.retryable = true;
        throw wrapped;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
