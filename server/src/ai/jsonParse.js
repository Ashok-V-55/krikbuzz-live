export function parseStrictJson(rawText) {
  if (typeof rawText !== "string") return null;
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}

export function sanitizePlainText(input, maxLen = 300) {
  if (typeof input !== "string") return "";
  // Remove ASCII control characters (except standard space) to prevent spoofing/injection quirks
  return input
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}
