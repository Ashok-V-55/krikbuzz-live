import {
  calculateRequiredRunRate,
  calculateRunRate,
  formatOvers,
  MAX_OVERS,
} from "../sim/engine.js";

export function buildPlayerLookup(match) {
  const map = new Map();
  for (const key of ["home", "away"]) {
    const team = match?.teams?.[key];
    if (!team?.players) continue;
    for (const p of team.players) {
      map.set(p.id, p.name);
    }
  }
  return map;
}

/**
 * Hydrates a compact Ball document into the exact official API/WS JSON format.
 */
export function hydrateBall(ball, match, playerLookup = null) {
  const lookup = playerLookup || buildPlayerLookup(match);
  const runs = ball.sa?.[0] ?? 0;
  const wickets = ball.sa?.[1] ?? 0;
  const legalBalls = ball.sa?.[2] ?? 0;
  const overRuns = ball.sa?.[3] ?? 0;
  const overLabel = formatOvers(legalBalls);
  const runRate = calculateRunRate(runs, legalBalls);
  const commentaryStatus = ball.cs || "pending";

  return {
    type: "ball",
    matchId: ball.m,
    cycle: ball.c,
    seq: ball.s,
    innings: ball.i,
    over: ball.o,
    ballInOver: ball.b,
    overLabel,
    eventCode: ball.e,
    isLegal: ball.l,
    extraType: ball.xt || null,
    runsOffBat: ball.rb,
    extraRuns: ball.ex,
    totalRuns: (ball.rb || 0) + (ball.ex || 0),
    isWicket: Boolean(ball.w),
    wicketType: ball.wt || null,
    batterId: ball.p,
    batterName: lookup.get(ball.p) || ball.p,
    bowlerId: ball.bw,
    bowlerName: lookup.get(ball.bw) || ball.bw,
    scoreAfter: {
      runs,
      wickets,
      legalBalls,
      overs: overLabel,
      runRate,
      overRuns,
    },
    commentary: ball.cm || null,
    commentaryStatus,
    commentarySource: commentaryStatus === "ready" && ball.cm ? "ai" : null,
    commentaryProvider: ball.cp || null,
    commentaryModel: ball.md || null,
    createdAt: ball.t instanceof Date ? ball.t.toISOString() : ball.t,
  };
}

export function serializeMatchSummary(match) {
  const lookup = buildPlayerLookup(match);
  const currentInn =
    match.inningsState?.[match.innings - 1] || match.inningsState?.[0] || null;
  const runs = currentInn?.runs ?? 0;
  const wickets = currentInn?.wickets ?? 0;
  const legalBalls = currentInn?.legalBalls ?? 0;
  const currentStartedOver = currentInn?.currentStartedOver ?? 0;
  const maxOvers = match.maxOvers || MAX_OVERS;
  const currentOver = Math.min(maxOvers, Math.floor(legalBalls / 6) + 1);
  const nextPredictableOver =
    match.status === "live" && currentStartedOver < maxOvers
      ? currentStartedOver + 1
      : null;

  const strikerEntry = currentInn?.battingCard?.find(
    (b) => b.playerId === currentInn.strikerId
  );
  const nonStrikerEntry = currentInn?.battingCard?.find(
    (b) => b.playerId === currentInn.nonStrikerId
  );
  const bowlerEntry = currentInn?.bowlingCard?.find(
    (b) => b.playerId === currentInn.bowlerId
  );

  return {
    id: match._id,
    title: match.title,
    venue: match.venue,
    format: match.format,
    maxOvers,
    status: match.status,
    cycle: match.cycle,
    lastSeq: match.lastSeq,
    innings: match.innings,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    target: match.target,
    requiredRunRate:
      match.innings === 2
        ? calculateRequiredRunRate(match.target, runs, legalBalls, maxOvers)
        : null,
    battingTeamKey: currentInn?.battingTeamKey || "home",
    bowlingTeamKey: currentInn?.bowlingTeamKey || "away",
    currentOver,
    currentStartedOver,
    nextPredictableOver,
    recentEvents: currentInn?.recentEvents || [],
    currentOverRuns: currentInn?.currentOverRuns ?? 0,
    striker: currentInn
      ? {
          id: currentInn.strikerId,
          name: lookup.get(currentInn.strikerId) || currentInn.strikerId,
          runs: strikerEntry?.runs ?? 0,
          balls: strikerEntry?.balls ?? 0,
          fours: strikerEntry?.fours ?? 0,
          sixes: strikerEntry?.sixes ?? 0,
        }
      : null,
    nonStriker: currentInn
      ? {
          id: currentInn.nonStrikerId,
          name: lookup.get(currentInn.nonStrikerId) || currentInn.nonStrikerId,
          runs: nonStrikerEntry?.runs ?? 0,
          balls: nonStrikerEntry?.balls ?? 0,
          fours: nonStrikerEntry?.fours ?? 0,
          sixes: nonStrikerEntry?.sixes ?? 0,
        }
      : null,
    bowler: currentInn
      ? {
          id: currentInn.bowlerId,
          name: lookup.get(currentInn.bowlerId) || currentInn.bowlerId,
          overs: formatOvers(bowlerEntry?.legalBalls ?? 0),
          runs: bowlerEntry?.runs ?? 0,
          wickets: bowlerEntry?.wickets ?? 0,
          economy: calculateRunRate(bowlerEntry?.runs ?? 0, bowlerEntry?.legalBalls ?? 0),
        }
      : null,
    inningsTotals: (match.inningsState || []).map((inn) => ({
      innings: inn.innings,
      battingTeamKey: inn.battingTeamKey,
      teamName: match.teams[inn.battingTeamKey].name,
      shortName: match.teams[inn.battingTeamKey].shortName,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: formatOvers(inn.legalBalls),
      runRate: calculateRunRate(inn.runs, inn.legalBalls),
    })),
    teams: {
      home: {
        code: match.teams.home.code,
        name: match.teams.home.name,
        shortName: match.teams.home.shortName,
        color: match.teams.home.color,
      },
      away: {
        code: match.teams.away.code,
        name: match.teams.away.name,
        shortName: match.teams.away.shortName,
        color: match.teams.away.color,
      },
    },
    tossText: match.tossText,
    resultText: match.resultText,
    simAutoRun: Boolean(match.simConfig?.autoRun),
    updatedAt: match.updatedAt,
  };
}

export function buildScorecard(match) {
  const lookup = buildPlayerLookup(match);
  return (match.inningsState || []).map((inn) => ({
    innings: inn.innings,
    teamKey: inn.battingTeamKey,
    teamName: match.teams[inn.battingTeamKey].name,
    shortName: match.teams[inn.battingTeamKey].shortName,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: formatOvers(inn.legalBalls),
    runRate: calculateRunRate(inn.runs, inn.legalBalls),
    extras: inn.extras,
    overRuns: (inn.overRuns || []).map((runs, idx) => ({
      over: idx + 1,
      runs: runs || 0,
    })),
    batting: inn.battingCard.map((b) => ({
      playerId: b.playerId,
      name: lookup.get(b.playerId) || b.playerId,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.balls > 0 ? Number(((b.runs / b.balls) * 100).toFixed(1)) : 0,
      isOut: b.isOut,
      dismissal: b.dismissal,
      isStriker: b.playerId === inn.strikerId && !b.isOut,
      isNonStriker: b.playerId === inn.nonStrikerId && !b.isOut,
    })),
    bowling: inn.bowlingCard.map((bw) => ({
      playerId: bw.playerId,
      name: lookup.get(bw.playerId) || bw.playerId,
      overs: formatOvers(bw.legalBalls),
      runs: bw.runs,
      wickets: bw.wickets,
      wides: bw.wides,
      noBalls: bw.noBalls,
      economy: calculateRunRate(bw.runs, bw.legalBalls),
    })),
    fallOfWickets: inn.fallOfWickets.map((f) => ({
      ...f,
      batterName: lookup.get(f.batterId) || f.batterId,
    })),
  }));
}
