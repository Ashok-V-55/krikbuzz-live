export class ApiError extends Error {
  constructor(status, message, code = "ERROR", details = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest(path, { method = "GET", body, token, withMeta = false } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Network error. Please check your connection.", "NETWORK_ERROR");
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const retryAfterHeader = res.headers.get("retry-after");
    const details = {
      ...(data.details || {}),
      ...(retryAfterHeader ? { retryAfterSec: Number(retryAfterHeader) } : {}),
    };
    throw new ApiError(
      res.status,
      data.error || `Request failed (HTTP ${res.status}).`,
      data.code || "HTTP_ERROR",
      Object.keys(details).length > 0 ? details : null
    );
  }

  if (withMeta) {
    return {
      data,
      fromOfflineCache: res.headers.get("x-krikbuzz-cache") === "offline",
    };
  }
  return data;
}
