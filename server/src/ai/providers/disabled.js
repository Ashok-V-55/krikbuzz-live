import { AppError } from "../../utils/errors.js";

export function createDisabledProvider() {
  return {
    name: "disabled",
    isConfigured: false,
    async generateText() {
      const err = new AppError(
        503,
        "AI provider is not configured on this server.",
        "AI_UNAVAILABLE"
      );
      err.retryable = false;
      throw err;
    },
  };
}
