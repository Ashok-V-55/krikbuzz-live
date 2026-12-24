import { InningsSummary } from "../models/InningsSummary.js";
import { Match } from "../models/Match.js";
import { calculateRunRate, formatOvers } from "../sim/engine.js";
import { buildPlayerLookup } from "../ws/protocol.js";
import { hasUnsupportedNumbers } from "./ask.js";
import { parseStrictJson } from "./jsonParse.js";

const SUMMARY_SYSTEM_PROMPT = `You are a cricket broadcast analyst summarizing a completed T20 innings.
Input is a verified JSON snapshot of the completed innings.
RULES:
1. Write EXACTLY 3 concise, insightful highlights (10–22 words each).
2. Use ONLY numbers, player names, and facts present in the input JSON. NEVER invent stats, shot locations, or historical comparisons.
3. If innings === 1 (isMatchFinished is false), the match is NOT over yet: NEVER say a team won, secured victory, clinched the match, or defeated the opponent. Describe only the innings total and target set.
4. Respond ONLY with a valid JSON object matching:
{"highlights":["string 1","string 2","string 3"]}`;

const PREMATURE_RESULT_RE =
  /\b(victory|victorious|won\b|wins\s+the\s+match|clinch(?:ed|es|ing)\s+(?:the\s+)?(?:win|match|victory)|seal(?:ed|s|ing)\s+(?:the\s+)?(?:win|match|victory)|defeat(?:ed|ing)|triumph(?:ed|ing)?|match\s+winner|lost\s+the\s+match)\b/i;

export function buildInningsSnapshot(match, inningsNumber) {
  const inn = match.inningsState?.[inningsNumber - 1];
  if (!inn) return null;

  const lookup = buildPlayerLookup(match);
  const teamName = match.teams[inn.battingTeamKey].name;
  const bowlingTeamName = match.teams[inn.bowlingTeamKey].name;

  const batters = [...inn.battingCard]
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls)
    .slice(0, 3)
    .map((b) => ({
      name: lookup.get(b.playerId) || b.playerId,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
      isOut: b.isOut,
    }));

  const bowlers = [...inn.bowlingCard]
    .filter((bw) => bw.legalBalls > 0 || bw.runs > 0)
    .sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)
    .slice(0, 3)
    .map((bw) => ({
      name: lookup.get(bw.playerId) || bw.playerId,
      wickets: bw.wickets,
      runs: bw.runs,
      overs: formatOvers(bw.legalBalls),
      economy: calculateRunRate(bw.runs, bw.legalBalls),
    }));

  const totalFours = inn.battingCard.reduce((s, b) => s + b.fours, 0);
  const totalSixes = inn.battingCard.reduce((s, b) => s + b.sixes, 0);
  const overRuns = (inn.overRuns || []).map((r, idx) => ({ over: idx + 1, runs: r || 0 }));
  const bestOver = overRuns.reduce((best, cur) => (cur.runs > best.runs ? cur : best), {
    over: 1,
    runs: 0,
  });

  return {
    matchId: match._id,
    cycle: match.cycle,
    innings: inningsNumber,
    isMatchFinished: inningsNumber === 2,
    targetSet: inningsNumber === 1 ? inn.runs + 1 : null,
    matchResult: inningsNumber === 2 ? match.resultText || null : null,
    teamName,
    bowlingTeamName,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: formatOvers(inn.legalBalls),
    scoreText: `${inn.runs}/${inn.wickets} (${formatOvers(inn.legalBalls)} ov)`,
    runRate: calculateRunRate(inn.runs, inn.legalBalls),
    extras: inn.extras?.total || 0,
    totalFours,
    totalSixes,
    bestOver,
    topBatters: batters,
    topBowlers: bowlers,
  };
}

export function validateSummaryResponse(rawText, statsSnapshot) {
  const parsed = parseStrictJson(rawText);
  if (!parsed || !Array.isArray(parsed.highlights) || parsed.highlights.length !== 3) {
    return { valid: false, reason: "Expected exactly 3 highlights." };
  }

  const cleaned = [];
  for (const line of parsed.highlights) {
    if (typeof line !== "string") return { valid: false, reason: "Highlight must be a string." };
    const trimmed = line.replace(/\s+/g, " ").trim();
    if (trimmed.length < 8 || trimmed.length > 220) {
      return { valid: false, reason: "Highlight length out of bounds." };
    }
    const unsupported = hasUnsupportedNumbers(trimmed, statsSnapshot);
    if (unsupported !== null) {
      return { valid: false, reason: `Unsupported number "${unsupported}" detected.` };
    }
    if (statsSnapshot?.innings === 1 && PREMATURE_RESULT_RE.test(trimmed)) {
      return {
        valid: false,
        reason: "First-innings summary cannot claim victory or a final match result.",
      };
    }
    cleaned.push(trimmed);
  }
  return { valid: true, highlights: cleaned };
}

export function serializeInningsSummary(doc) {
  return {
    matchId: doc.matchId,
    cycle: doc.cycle,
    innings: doc.innings,
    teamName: doc.teamName,
    scoreText: doc.scoreText,
    highlights: doc.highlights || [],
    status: doc.status,
    provider: doc.provider || null,
    model: doc.model || null,
    errorReason: doc.errorReason || null,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
  };
}

export async function generateAndPersistInningsSummary({
  matchId,
  cycle,
  innings,
  match = null,
  aiAdapter,
  onSummary = null,
}) {
  // Idempotency guard: do not regenerate if a ready summary already exists
  const existing = await InningsSummary.findOne({ matchId, cycle, innings }).lean();
  if (existing && existing.status === "ready") {
    return serializeInningsSummary(existing);
  }

  const matchDoc = match || (await Match.findById(matchId).lean());
  if (!matchDoc) return null;

  const snapshot = buildInningsSnapshot(matchDoc, innings);
  if (!snapshot) return null;

  let docFields = {
    matchId,
    cycle,
    innings,
    teamName: snapshot.teamName,
    scoreText: snapshot.scoreText,
    statsSnapshot: snapshot,
    highlights: [],
    status: "unavailable",
    provider: null,
    model: null,
    errorReason: null,
  };

  if (!aiAdapter || !aiAdapter.isConfigured) {
    docFields.errorReason = "AI provider not configured.";
  } else {
    try {
      const res = await aiAdapter.generateText({
        purpose: "qa",
        priority: "p2",
        systemPrompt: SUMMARY_SYSTEM_PROMPT,
        userPrompt: JSON.stringify(snapshot),
        maxTokens: 320,
        temperature: 0.25,
        jsonMode: true,
        timeoutMs: 10_000,
      });

      const check = validateSummaryResponse(res.text, snapshot);
      if (check.valid) {
        docFields.highlights = check.highlights;
        docFields.status = "ready";
        docFields.provider = res.provider;
        docFields.model = res.model;
      } else {
        docFields.errorReason = check.reason;
        docFields.provider = res.provider;
        docFields.model = res.model;
      }
    } catch (err) {
      docFields.errorReason = err?.message || "AI summary request failed.";
    }
  }

  const saved = await InningsSummary.findOneAndUpdate(
    { matchId, cycle, innings },
    { $set: docFields },
    { upsert: true, returnDocument: "after" }
  ).lean();

  const serialized = serializeInningsSummary(saved);
  if (onSummary) {
    onSummary(matchId, serialized);
  }
  return serialized;
}

export async function listCurrentCycleSummaries(matchId, cycle) {
  const docs = await InningsSummary.find({ matchId, cycle }).sort({ innings: 1 }).lean();
  return docs.map(serializeInningsSummary);
}
