import { createDefaultTeams } from "./teams.js";

export const MAX_OVERS = 20;
export const MAX_WICKETS = 10;
export const DEFAULT_BREAK_MS = 6_000;
export const DEFAULT_INTERMISSION_MS = 15_000;

export function formatOvers(legalBalls) {
  const safe = Math.max(0, Number(legalBalls) || 0);
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

export function calculateRunRate(runs, legalBalls) {
  if (!legalBalls || legalBalls <= 0) return 0;
  return Number((runs / (legalBalls / 6)).toFixed(2));
}

export function calculateRequiredRunRate(target, runs, legalBalls, maxOvers = MAX_OVERS) {
  if (target == null) return null;
  const remainingRuns = target - runs;
  if (remainingRuns <= 0) return 0;
  const remainingBalls = maxOvers * 6 - legalBalls;
  if (remainingBalls <= 0) return null;
  return Number((remainingRuns / (remainingBalls / 6)).toFixed(2));
}

function getBowlerPool(team) {
  return team.players.filter((p) => p.role === "bowl" || p.role === "all");
}

export function createInitialInningsState(inningsNumber, battingTeamKey, bowlingTeamKey, teams) {
  const batTeam = teams[battingTeamKey];
  const bowlTeam = teams[bowlingTeamKey];
  const bowlers = getBowlerPool(bowlTeam);

  const opener1 = batTeam.players[0];
  const opener2 = batTeam.players[1];
  const openingBowler = bowlers[0] || bowlTeam.players[bowlTeam.players.length - 1];

  return {
    innings: inningsNumber,
    battingTeamKey,
    bowlingTeamKey,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, total: 0 },
    currentStartedOver: 0,
    currentOverRuns: 0,
    overRuns: [],
    strikerId: opener1.id,
    nonStrikerId: opener2.id,
    bowlerId: openingBowler.id,
    lastBowlerId: null,
    nextBatterIdx: 2,
    battingCard: [
      { playerId: opener1.id, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: null },
      { playerId: opener2.id, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: null },
    ],
    bowlingCard: [
      { playerId: openingBowler.id, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 },
    ],
    fallOfWickets: [],
    recentEvents: [],
  };
}

export function createInitialMatchDoc({
  matchId = "demo",
  cycle = 1,
  lastSeq = 0,
  intervalMs = 2900,
  title = "Deccan Royals vs Coastal Titans",
} = {}) {
  const teams = createDefaultTeams();
  const homeBatsFirst = cycle % 2 === 1;
  const battingKey = homeBatsFirst ? "home" : "away";
  const bowlingKey = homeBatsFirst ? "away" : "home";
  const battingTeam = teams[battingKey];

  return {
    _id: matchId,
    title,
    venue: "Night Pavilion Stadium",
    format: "T20",
    maxOvers: MAX_OVERS,
    status: "live",
    cycle,
    lastSeq,
    appliedSeq: lastSeq,
    innings: 1,
    teams,
    tossText: `${battingTeam.name} won the toss and elected to bat first.`,
    target: null,
    resultText: null,
    inningsBreakUntil: null,
    nextCycleAt: null,
    inningsState: [createInitialInningsState(1, battingKey, bowlingKey, teams)],
    simConfig: { autoRun: true, intervalMs },
    simLease: { ownerId: null, expiresAt: null },
  };
}

export function createNextCycleFields(match, _opts = {}) {
  const nextCycle = (match.cycle || 1) + 1;
  const teams = match.teams || createDefaultTeams();
  const homeBatsFirst = nextCycle % 2 === 1;
  const battingKey = homeBatsFirst ? "home" : "away";
  const bowlingKey = homeBatsFirst ? "away" : "home";

  // CRITICAL: never reset `lastSeq` or `appliedSeq` across cycles!
  return {
    status: "live",
    cycle: nextCycle,
    innings: 1,
    tossText: `${teams[battingKey].name} won the toss and elected to bat first.`,
    target: null,
    resultText: null,
    inningsBreakUntil: null,
    nextCycleAt: null,
    inningsState: [createInitialInningsState(1, battingKey, bowlingKey, teams)],
  };
}

function getPlayerMap(teams) {
  const map = new Map();
  for (const key of ["home", "away"]) {
    for (const p of teams[key].players) {
      map.set(p.id, p.name);
    }
  }
  return map;
}

function pickNextBowler(bowlTeam, currentBowlerId, rng) {
  const pool = getBowlerPool(bowlTeam).filter((p) => p.id !== currentBowlerId);
  if (pool.length === 0) return currentBowlerId;
  const idx = Math.floor(rng() * pool.length);
  return pool[idx].id;
}

/**
 * Generates realistic T20 delivery outcomes.
 * Injectable `rng` makes tests 100% deterministic.
 */
export function rollDeliveryOutcome(rng = Math.random, context = {}) {
  const over = context.over || 1;
  const isDeath = over >= 16;
  const isPowerplay = over <= 6;
  const r = rng();

  // Base probabilities summing to 1.00
  let pDot = isDeath ? 0.24 : isPowerplay ? 0.34 : 0.31;
  let p1 = isDeath ? 0.31 : isPowerplay ? 0.31 : 0.38;
  let p2 = 0.08;
  let p3 = 0.01;
  let p4 = isDeath ? 0.14 : isPowerplay ? 0.13 : 0.09;
  let p6 = isDeath ? 0.09 : 0.05;
  let pW = isDeath ? 0.065 : 0.045;
  let pWD = 0.04;
  // Remaining ~0.025 is NB

  const thresholds = [
    [pDot, { eventCode: "0", runsOffBat: 0, extraRuns: 0, extraType: null, isLegal: true, isWicket: false }],
    [p1, { eventCode: "1", runsOffBat: 1, extraRuns: 0, extraType: null, isLegal: true, isWicket: false }],
    [p2, { eventCode: "2", runsOffBat: 2, extraRuns: 0, extraType: null, isLegal: true, isWicket: false }],
    [p3, { eventCode: "3", runsOffBat: 3, extraRuns: 0, extraType: null, isLegal: true, isWicket: false }],
    [p4, { eventCode: "4", runsOffBat: 4, extraRuns: 0, extraType: null, isLegal: true, isWicket: false }],
    [p6, { eventCode: "6", runsOffBat: 6, extraRuns: 0, extraType: null, isLegal: true, isWicket: false }],
    [pW, { eventCode: "W", runsOffBat: 0, extraRuns: 0, extraType: null, isLegal: true, isWicket: true, wicketType: pickWicketType(rng) }],
    [pWD, { eventCode: "WD", runsOffBat: 0, extraRuns: 1, extraType: "wide", isLegal: false, isWicket: false }],
  ];

  let acc = 0;
  for (const [prob, outcome] of thresholds) {
    acc += prob;
    if (r < acc) return outcome;
  }

  // No-ball: 1 extra + occasional runs off bat
  const nbBatRoll = rng();
  const nbBatRuns = nbBatRoll < 0.5 ? 0 : nbBatRoll < 0.78 ? 1 : nbBatRoll < 0.92 ? 4 : 6;
  return {
    eventCode: "NB",
    runsOffBat: nbBatRuns,
    extraRuns: 1,
    extraType: "no_ball",
    isLegal: false,
    isWicket: false,
  };
}

function pickWicketType(rng) {
  const r = rng();
  if (r < 0.42) return "caught";
  if (r < 0.66) return "bowled";
  if (r < 0.80) return "lbw";
  if (r < 0.92) return "run_out";
  return "stumped";
}

function cloneInnings(inn) {
  return {
    innings: inn.innings,
    battingTeamKey: inn.battingTeamKey,
    bowlingTeamKey: inn.bowlingTeamKey,
    runs: inn.runs,
    wickets: inn.wickets,
    legalBalls: inn.legalBalls,
    extras: { ...inn.extras },
    currentStartedOver: inn.currentStartedOver,
    currentOverRuns: inn.currentOverRuns,
    overRuns: [...(inn.overRuns || [])],
    strikerId: inn.strikerId,
    nonStrikerId: inn.nonStrikerId,
    bowlerId: inn.bowlerId,
    lastBowlerId: inn.lastBowlerId,
    nextBatterIdx: inn.nextBatterIdx,
    battingCard: inn.battingCard.map((b) => ({ ...b })),
    bowlingCard: inn.bowlingCard.map((b) => ({ ...b })),
    fallOfWickets: inn.fallOfWickets.map((f) => ({ ...f })),
    recentEvents: [...(inn.recentEvents || [])],
  };
}

function getOrCreateBatter(inn, playerId) {
  let entry = inn.battingCard.find((b) => b.playerId === playerId);
  if (!entry) {
    entry = { playerId, runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: null };
    inn.battingCard.push(entry);
  }
  return entry;
}

function getOrCreateBowler(inn, playerId) {
  let entry = inn.bowlingCard.find((b) => b.playerId === playerId);
  if (!entry) {
    entry = { playerId, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 };
    inn.bowlingCard.push(entry);
  }
  return entry;
}

/**
 * Pure transition: applies one delivery to `matchDoc` (plain object).
 * Never mutates input. Returns `{ nextMatch, ballData, events }`.
 */
export function applyDelivery(
  matchDoc,
  outcomeInput,
  {
    now = new Date(),
    rng = Math.random,
    breakDurationMs = DEFAULT_BREAK_MS,
    intermissionDurationMs = DEFAULT_INTERMISSION_MS,
  } = {}
) {
  if (matchDoc.status !== "live") {
    throw new Error(`Cannot apply delivery when match status is "${matchDoc.status}".`);
  }

  const maxOvers = matchDoc.maxOvers || MAX_OVERS;
  const inningsList = matchDoc.inningsState.map(cloneInnings);
  const inn = inningsList[matchDoc.innings - 1];
  const batTeam = matchDoc.teams[inn.battingTeamKey];
  const bowlTeam = matchDoc.teams[inn.bowlingTeamKey];
  const playerMap = getPlayerMap(matchDoc.teams);

  const isWide = outcomeInput.extraType === "wide";
  const isNoBall = outcomeInput.extraType === "no_ball";
  const isLegal = outcomeInput.isLegal !== undefined ? Boolean(outcomeInput.isLegal) : !isWide && !isNoBall;
  const runsOffBat = Number(outcomeInput.runsOffBat || 0);
  const extraRuns = Number(outcomeInput.extraRuns ?? (isWide || isNoBall ? 1 : 0));
  const totalRuns = runsOffBat + extraRuns;
  const isWicket = Boolean(outcomeInput.isWicket) && isLegal; // Simplified: no wickets off wide/NB
  const wicketType = isWicket ? outcomeInput.wicketType || "caught" : null;
  const eventCode =
    outcomeInput.eventCode ||
    (isWide ? "WD" : isNoBall ? "NB" : isWicket ? "W" : String(runsOffBat));

  const activeOver = Math.floor(inn.legalBalls / 6) + 1;
  const events = {
    startedOver: null,
    completedOver: null,
    inningsEnded: null,
    matchCompleted: null,
  };

  // Detect start of over `activeOver` (first delivery — even if wide/no-ball — locks predictions!)
  if (inn.currentStartedOver < activeOver) {
    inn.currentStartedOver = activeOver;
    inn.currentOverRuns = 0;
    events.startedOver = {
      cycle: matchDoc.cycle,
      innings: matchDoc.innings,
      over: activeOver,
    };
  }

  const batterId = inn.strikerId;
  const bowlerId = inn.bowlerId;
  const batter = getOrCreateBatter(inn, batterId);
  const bowler = getOrCreateBowler(inn, bowlerId);

  // Team & over totals
  inn.runs += totalRuns;
  inn.currentOverRuns += totalRuns;
  inn.overRuns[activeOver - 1] = (inn.overRuns[activeOver - 1] || 0) + totalRuns;

  if (isWide) {
    inn.extras.wides += extraRuns;
    inn.extras.total += extraRuns;
    bowler.wides += 1;
    bowler.runs += totalRuns;
    // Wides do not count as legal balls or balls faced
  } else if (isNoBall) {
    inn.extras.noBalls += extraRuns;
    inn.extras.total += extraRuns;
    bowler.noBalls += 1;
    bowler.runs += totalRuns;
    batter.balls += 1;
    batter.runs += runsOffBat;
    if (runsOffBat === 4) batter.fours += 1;
    if (runsOffBat === 6) batter.sixes += 1;
  } else {
    inn.legalBalls += 1;
    batter.balls += 1;
    bowler.legalBalls += 1;
    bowler.runs += totalRuns;
    batter.runs += runsOffBat;
    if (runsOffBat === 4) batter.fours += 1;
    if (runsOffBat === 6) batter.sixes += 1;
  }

  const ballInOver = isLegal ? ((inn.legalBalls - 1) % 6) + 1 : inn.legalBalls % 6;

  if (isWicket) {
    inn.wickets += 1;
    batter.isOut = true;
    const bowlerName = playerMap.get(bowlerId) || bowlerId;
    batter.dismissal =
      wicketType === "run_out"
        ? "run out"
        : wicketType === "bowled"
        ? `b ${bowlerName}`
        : wicketType === "lbw"
        ? `lbw b ${bowlerName}`
        : wicketType === "stumped"
        ? `st b ${bowlerName}`
        : `c & b ${bowlerName}`;

    // Real cricket rule: bowler is NOT credited with run-out wickets
    if (wicketType !== "run_out") {
      bowler.wickets += 1;
    }

    inn.fallOfWickets.push({
      wicket: inn.wickets,
      score: inn.runs,
      overLabel: formatOvers(inn.legalBalls),
      batterId,
    });

    if (inn.wickets < MAX_WICKETS && inn.nextBatterIdx < batTeam.players.length) {
      const nextBatter = batTeam.players[inn.nextBatterIdx];
      inn.nextBatterIdx += 1;
      inn.strikerId = nextBatter.id;
      getOrCreateBatter(inn, nextBatter.id);
    }
  }

  const overFinishedByBalls = isLegal && inn.legalBalls % 6 === 0;
  const chaseWon = matchDoc.innings === 2 && matchDoc.target != null && inn.runs >= matchDoc.target;
  const inningsAllOut = inn.wickets >= MAX_WICKETS;
  const inningsOversDone = inn.legalBalls >= maxOvers * 6;
  const inningsEnded = chaseWon || inningsAllOut || inningsOversDone;

  // Compact score snapshot captured right after this ball (before over-reset clears currentOverRuns)
  const scoreAfterCompact = [inn.runs, inn.wickets, inn.legalBalls, inn.currentOverRuns];

  // Track last 12 ball chips on match doc for instant scoreboard strip
  const chip =
    isWide && runsOffBat === 0
      ? "WD"
      : isNoBall
      ? `NB${runsOffBat > 0 ? `+${runsOffBat}` : ""}`
      : isWicket
      ? "W"
      : String(runsOffBat);
  inn.recentEvents = [...inn.recentEvents.slice(-11), chip];

  // Strike rotation on odd runs (unless run-out/wicket ended the innings)
  if (!inningsEnded) {
    const runsForStrike = isWide ? Math.max(0, extraRuns - 1) : runsOffBat;
    if (runsForStrike % 2 === 1 && !isWicket) {
      const prev = inn.strikerId;
      inn.strikerId = inn.nonStrikerId;
      inn.nonStrikerId = prev;
    }
  }

  // Over completion & bowler/strike rotation
  if (overFinishedByBalls || inningsEnded) {
    events.completedOver = {
      cycle: matchDoc.cycle,
      innings: matchDoc.innings,
      over: activeOver,
      actualRuns: inn.overRuns[activeOver - 1] || 0,
      isPartial: !overFinishedByBalls,
    };

    if (!inningsEnded && overFinishedByBalls) {
      // End-of-over strike swap + bowler change
      const prev = inn.strikerId;
      inn.strikerId = inn.nonStrikerId;
      inn.nonStrikerId = prev;
      inn.lastBowlerId = inn.bowlerId;
      inn.bowlerId = pickNextBowler(bowlTeam, inn.bowlerId, rng);
      getOrCreateBowler(inn, inn.bowlerId);
      inn.currentOverRuns = 0;
    }
  }

  const nextSeq = (matchDoc.lastSeq || 0) + 1;
  let status = matchDoc.status;
  let target = matchDoc.target;
  let resultText = matchDoc.resultText;
  let inningsBreakUntil = matchDoc.inningsBreakUntil;
  let nextCycleAt = matchDoc.nextCycleAt;

  if (inningsEnded) {
    events.inningsEnded = {
      cycle: matchDoc.cycle,
      innings: matchDoc.innings,
      voidAfterOver: activeOver,
    };

    if (matchDoc.innings === 1) {
      target = inn.runs + 1;
      status = "innings_break";
      inningsBreakUntil = new Date(now.getTime() + breakDurationMs);
      nextCycleAt = null;
    } else {
      status = "completed";
      inningsBreakUntil = null;
      nextCycleAt = new Date(now.getTime() + intermissionDurationMs);

      const firstInnings = inningsList[0];
      const firstBatTeamName = matchDoc.teams[firstInnings.battingTeamKey].name;
      const chaseBatTeamName = matchDoc.teams[inn.battingTeamKey].name;

      if (chaseWon) {
        const wktsLeft = MAX_WICKETS - inn.wickets;
        resultText = `${chaseBatTeamName} won by ${wktsLeft} ${wktsLeft === 1 ? "wicket" : "wickets"}`;
      } else if (inn.runs === firstInnings.runs) {
        resultText = "Match tied";
      } else {
        const margin = firstInnings.runs - inn.runs;
        resultText = `${firstBatTeamName} won by ${margin} ${margin === 1 ? "run" : "runs"}`;
      }

      events.matchCompleted = {
        cycle: matchDoc.cycle,
        resultText,
      };
    }
  }

  const nextMatch = {
    status,
    lastSeq: nextSeq,
    appliedSeq: nextSeq,
    target,
    resultText,
    inningsBreakUntil,
    nextCycleAt,
    inningsState: inningsList,
  };

  const ballData = {
    m: matchDoc._id,
    c: matchDoc.cycle,
    s: nextSeq,
    i: matchDoc.innings,
    o: activeOver,
    b: ballInOver,
    l: isLegal,
    e: eventCode,
    rb: runsOffBat,
    ex: extraRuns,
    xt: isWide ? "wide" : isNoBall ? "no_ball" : null,
    w: isWicket,
    wt: wicketType,
    p: batterId,
    bw: bowlerId,
    sa: scoreAfterCompact,
    cm: null,
    cs: "pending",
    cp: null,
    md: null,
    t: now,
  };

  return { nextMatch, ballData, events };
}

/**
 * Transitions `innings_break -> live (innings 2)` or `completed -> live (cycle+1)`
 * when their scheduled timestamp has passed (or when `force: true`).
 */
export function advanceMatchPhaseIfDue(matchDoc, { now = new Date(), force = false } = {}) {
  if (matchDoc.status === "innings_break") {
    const due = matchDoc.inningsBreakUntil ? new Date(matchDoc.inningsBreakUntil) <= now : true;
    if (force || due) {
      const inn1 = matchDoc.inningsState[0];
      const nextInn2 = createInitialInningsState(
        2,
        inn1.bowlingTeamKey,
        inn1.battingTeamKey,
        matchDoc.teams
      );
      return {
        transitioned: true,
        type: "innings_started",
        updates: {
          status: "live",
          innings: 2,
          inningsBreakUntil: null,
          inningsState: [inn1, nextInn2],
        },
      };
    }
  }

  if (matchDoc.status === "completed") {
    const due = matchDoc.nextCycleAt ? new Date(matchDoc.nextCycleAt) <= now : true;
    if (force || due) {
      return {
        transitioned: true,
        type: "cycle_restarted",
        updates: createNextCycleFields(matchDoc),
      };
    }
  }

  return { transitioned: false, type: null, updates: null };
}
