import { createDisabledProvider } from "./providers/disabled.js";
import { createGeminiProvider } from "./providers/gemini.js";
import { createOpenAiCompatProvider } from "./providers/openaiCompat.js";
import { QuotaGuard } from "./quotaGuard.js";

function buildProvider(
  { provider, apiKey, modelFast, modelQa, fallbackModels, baseUrl },
  quotaGuard
) {
  if (!provider || provider === "disabled" || !apiKey) {
    return createDisabledProvider();
  }
  if (provider === "gemini") {
    return createGeminiProvider({ apiKey, modelFast, modelQa, fallbackModels, quotaGuard });
  }
  if (provider === "groq" || provider === "openrouter" || provider === "openai_compat") {
    return createOpenAiCompatProvider({
      providerName: provider,
      apiKey,
      baseUrl,
      modelFast,
      modelQa,
      quotaGuard,
    });
  }
  return createDisabledProvider();
}

export function createAiAdapter(
  aiConfig = {},
  { primaryProvider = null, fallbackProvider = null, quotaGuard = new QuotaGuard() } = {}
) {
  const primary = primaryProvider || buildProvider(aiConfig, quotaGuard);
  const fallback =
    fallbackProvider ||
    (aiConfig.fallbackProvider && aiConfig.fallbackApiKey
      ? buildProvider(
          {
            provider: aiConfig.fallbackProvider,
            apiKey: aiConfig.fallbackApiKey,
            modelFast: aiConfig.fallbackModelFast || aiConfig.fallbackModel,
            modelQa: aiConfig.fallbackModelQa || aiConfig.fallbackModel,
          },
          quotaGuard
        )
      : null);

  return {
    get providerName() {
      return primary.name;
    },
    get fallbackProviderName() {
      return fallback?.isConfigured ? fallback.name : null;
    },
    get isConfigured() {
      return Boolean(primary.isConfigured || fallback?.isConfigured);
    },
    async hydrateQuota() {
      return quotaGuard.hydrateFromDb();
    },
    getQuotaSnapshot() {
      const merged = {};
      if (typeof primary.getQuotaSnapshot === "function") {
        Object.assign(merged, primary.getQuotaSnapshot());
      }
      if (fallback && typeof fallback.getQuotaSnapshot === "function") {
        Object.assign(merged, fallback.getQuotaSnapshot());
      }
      return Object.keys(merged).length > 0 ? merged : quotaGuard.getSnapshot();
    },
    async generateText(options) {
      try {
        return await primary.generateText(options);
      } catch (err) {
        if (fallback?.isConfigured && (err?.retryable || !primary.isConfigured)) {
          return fallback.generateText(options);
        }
        throw err;
      }
    },
  };
}
