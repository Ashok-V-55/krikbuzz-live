const TOKEN_KEY = "krikbuzz_token";
const USER_KEY = "krikbuzz_user";
const LAST_SEQ_PREFIX = "krikbuzz_last_seq_";
const PUBLIC_SCORECARD_PREFIX = "krikbuzz_public_scorecard_";

export function loadAuth() {
  try {
    const token = window.localStorage.getItem(TOKEN_KEY);
    const rawUser = window.localStorage.getItem(USER_KEY);
    if (!token || !rawUser) return { token: null, user: null };
    return { token, user: JSON.parse(rawUser) };
  } catch {
    return { token: null, user: null };
  }
}

export function saveAuth(token, user) {
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
    window.localStorage.setItem(USER_KEY, JSON.stringify(user));
  } catch {
    // ignore storage quota/privacy errors
  }
}

export function clearAuth() {
  try {
    window.localStorage.removeItem(TOKEN_KEY);
    window.localStorage.removeItem(USER_KEY);
  } catch {
    // ignore
  }
}

export function loadLastSeq(matchId) {
  try {
    const raw = window.sessionStorage.getItem(`${LAST_SEQ_PREFIX}${matchId}`);
    if (!raw) return null;
    const n = Number.parseInt(raw, 10);
    return Number.isInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  }
}

export function saveLastSeq(matchId, seq) {
  try {
    if (Number.isInteger(seq) && seq >= 0) {
      window.sessionStorage.setItem(`${LAST_SEQ_PREFIX}${matchId}`, String(seq));
    }
  } catch {
    // ignore
  }
}

/**
 * Persists strictly PUBLIC match/scorecard data for offline viewing (B2).
 * NEVER stores JWTs, emails, passwords, user IDs, predictions, or private chat/auth data.
 */
export function savePublicScorecard(matchId, { match, scorecard, inningsSummaries, lastSeq, savedAt }) {
  if (!match || !Array.isArray(scorecard)) return;
  try {
    const safeSnapshot = {
      match,
      scorecard,
      inningsSummaries: Array.isArray(inningsSummaries) ? inningsSummaries : [],
      lastSeq: Number.isInteger(lastSeq) ? lastSeq : match.lastSeq ?? 0,
      savedAt: savedAt || new Date().toISOString(),
    };
    window.localStorage.setItem(`${PUBLIC_SCORECARD_PREFIX}${matchId}`, JSON.stringify(safeSnapshot));
  } catch {
    // ignore quota/privacy errors
  }
}

export function loadPublicScorecard(matchId) {
  try {
    const raw = window.localStorage.getItem(`${PUBLIC_SCORECARD_PREFIX}${matchId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.match || !Array.isArray(parsed.scorecard)) {
      return null;
    }
    return {
      match: parsed.match,
      scorecard: parsed.scorecard,
      inningsSummaries: Array.isArray(parsed.inningsSummaries) ? parsed.inningsSummaries : [],
      lastSeq: Number.isInteger(parsed.lastSeq) ? parsed.lastSeq : parsed.match.lastSeq ?? 0,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : null,
    };
  } catch {
    return null;
  }
}
