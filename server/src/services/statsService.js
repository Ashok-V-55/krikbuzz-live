import { Ball } from "../models/Ball.js";
import { Match } from "../models/Match.js";
import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
  MAX_OVERS,
} from "../sim/engine.js";
import { AppError } from "../utils/errors.js";
import { buildPlayerLookup, hydrateBall } from "../ws/protocol.js";

/**
 * Computes ALL match statistics deterministically from stored MongoDB documents.
 * The LLM never performs cricket arithmetic on its own.
 */
export async function getMatchFacts(matchId) {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }

  const lookup = buildPlayerLookup(match);
  const currentInn = match.inningsState[match.innings - 1] || match.inningsState[0];
  const maxOvers = match.maxOvers || MAX_OVERS;

  const recentDocs = await Ball.find({ m: matchId, c: match.cycle })
    .sort({ s: -1 })
    .limit(6)
    .lean();
  recentDocs.reverse();
  const recentBalls = recentDocs.map((d) => ({
    seq: d.s,
    overLabel: formatOvers(d.sa?.[2] ?? 0),
    eventCode: d.e,
    runs: (d.rb || 0) + (d.ex || 0),
    batter: lookup.get(d.p) || d.p,
    bowler: lookup.get(d.bw) || d.bw,
    isWicket: Boolean(d.w),
  }));

  // Aggregate across BOTH innings of the current cycle
  const allBatters = [];
  const allBowlers = [];
  let totalFours = 0;
  let totalSixes = 0;
  let totalWickets = 0;

  const inningsSummaries = (match.inningsState || []).map((inn) => {
    const teamName = match.teams[inn.battingTeamKey].name;
    let innFours = 0;
    let innSixes = 0;

    for (const b of inn.battingCard) {
      innFours += b.fours;
      innSixes += b.sixes;
      allBatters.push({
        name: lookup.get(b.playerId) || b.playerId,
        team: teamName,
        innings: inn.innings,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
        isOut: b.isOut,
      });
    }

    for (const bw of inn.bowlingCard) {
      if (bw.legalBalls === 0 && bw.runs === 0 && bw.wides === 0 && bw.noBalls === 0) continue;
      allBowlers.push({
        name: lookup.get(bw.playerId) || bw.playerId,
        innings: inn.innings,
        wickets: bw.wickets,
        runs: bw.runs,
        overs: formatOvers(bw.legalBalls),
        economy: calculateRunRate(bw.runs, bw.legalBalls),
      });
    }

    totalFours += innFours;
    totalSixes += innSixes;
    totalWickets += inn.wickets;

    return {
      innings: inn.innings,
      team: teamName,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
      fours: innFours,
      sixes: innSixes,
      extras: inn.extras?.total || 0,
    };
  });

  allBatters.sort((a, b) => b.runs - a.runs || a.balls - b.balls);
  allBowlers.sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);

  const runs = currentInn?.runs ?? 0;
  const wickets = currentInn?.wickets ?? 0;
  const legalBalls = currentInn?.legalBalls ?? 0;
  const ballsRemaining = Math.max(0, maxOvers * 6 - legalBalls);
  const runsNeeded = match.target != null ? Math.max(0, match.target - runs) : null;

  return {
    matchId: match._id,
    title: match.title,
    cycle: match.cycle,
    status: match.status,
    lastSeq: match.lastSeq,
    innings: match.innings,
    battingTeam: match.teams[currentInn.battingTeamKey].name,
    bowlingTeam: match.teams[currentInn.bowlingTeamKey].name,
    score: `${runs}/${wickets}`,
    runs,
    wickets,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    target: match.target,
    runsNeeded,
    ballsRemaining,
    requiredRunRate:
      match.innings === 2
        ? calculateRequiredRunRate(match.target, runs, legalBalls, maxOvers)
        : null,
    resultText: match.resultText,
    currentStriker: allBatters.find((b) => b.name === (lookup.get(currentInn.strikerId) || "")) || null,
    currentBowler: allBowlers.find((bw) => bw.name === (lookup.get(currentInn.bowlerId) || "")) || null,
    topScorer: allBatters[0] || null,
    leadingWicketTaker: allBowlers[0] || null,
    totalFours,
    totalSixes,
    totalWickets,
    inningsSummaries,
    recentBalls,
  };
}

export function buildDeterministicAnswer(question, facts) {
  const q = question.toLowerCase();

  if (/top scor|highest scor|most runs|leading run/.test(q)) {
    if (!facts.topScorer || (facts.topScorer.runs === 0 && facts.topScorer.balls === 0)) {
      return `No runs have been scored yet in Cycle ${facts.cycle} (${facts.score} in ${facts.overs} overs).`;
    }
    const t = facts.topScorer;
    const fLabel = t.fours === 1 ? "four" : "fours";
    const sLabel = t.sixes === 1 ? "six" : "sixes";
    return `${t.name} (${t.team}) is the top scorer with ${t.runs} runs off ${t.balls} balls (${t.fours} ${fLabel}, ${t.sixes} ${sLabel}, SR ${t.strikeRate}).`;
  }

  if (/wicket.?taker|most wickets|best bowler|leading bowler/.test(q)) {
    if (!facts.leadingWicketTaker || facts.leadingWicketTaker.wickets === 0) {
      return `No wickets have fallen yet in Cycle ${facts.cycle} (${facts.score} in ${facts.overs} overs).`;
    }
    const bw = facts.leadingWicketTaker;
    return `${bw.name} leads the wicket column with ${bw.wickets} ${bw.wickets === 1 ? "wicket" : "wickets"} for ${bw.runs} runs in ${bw.overs} overs (economy ${bw.economy}).`;
  }

  if (/run rate|crr|rrr|required/.test(q)) {
    const rrrText =
      facts.requiredRunRate != null
        ? ` Required run rate is ${facts.requiredRunRate} (${facts.runsNeeded} needed from ${facts.ballsRemaining} balls).`
        : "";
    return `Current run rate for ${facts.battingTeam} is ${facts.runRate} (${facts.score} in ${facts.overs} overs).${rrrText}`;
  }

  if (/boundar|four|six/.test(q)) {
    return `In Cycle ${facts.cycle} so far, there have been ${facts.totalFours} fours and ${facts.totalSixes} sixes across both innings.`;
  }

  if (/last|recent|latest/.test(q)) {
    if (facts.recentBalls.length === 0) {
      return `No deliveries have been bowled yet in Cycle ${facts.cycle}.`;
    }
    const seqSummary = facts.recentBalls
      .map((b) => `${b.overLabel}: ${b.eventCode}`)
      .join(", ");
    return `Last ${facts.recentBalls.length} deliveries — ${seqSummary}. Current score is ${facts.battingTeam} ${facts.score} (${facts.overs} overs).`;
  }

  if (/wicket/.test(q)) {
    return `${facts.totalWickets} total ${facts.totalWickets === 1 ? "wicket has" : "wickets have"} fallen in Cycle ${facts.cycle}; ${facts.battingTeam} is currently ${facts.score} (${facts.overs} overs).`;
  }

  if (facts.status === "completed" && facts.resultText) {
    return `Match completed (Cycle ${facts.cycle}): ${facts.resultText}.`;
  }

  const chaseText =
    facts.target != null
      ? ` Chasing ${facts.target}, they need ${facts.runsNeeded} runs from ${facts.ballsRemaining} balls (RRR ${facts.requiredRunRate}).`
      : "";
  return `${facts.battingTeam} is ${facts.score} after ${facts.overs} overs (CRR ${facts.runRate}) in innings ${facts.innings} of Cycle ${facts.cycle}.${chaseText}`;
}
