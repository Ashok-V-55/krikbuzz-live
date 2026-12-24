import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  advanceMatchPhaseIfDue,
  applyDelivery,
  calculateRunRate,
  createInitialMatchDoc,
  createNextCycleFields,
  formatOvers,
  MAX_OVERS,
} from "../src/sim/engine.js";
import {
  calculatePredictionPoints,
  getBucketForRuns,
} from "../src/services/predictionService.js";

describe("T20 Scoring Engine (pure unit tests)", () => {
  it("formats overs and run rates accurately from legal balls only", () => {
    assert.equal(formatOvers(0), "0.0");
    assert.equal(formatOvers(1), "0.1");
    assert.equal(formatOvers(6), "1.0");
    assert.equal(formatOvers(27), "4.3");
    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(36, 24), 9);
    assert.equal(calculateRunRate(58, 40), 8.7);
  });

  it("handles wides without advancing legal balls, overs, or batter balls faced", () => {
    const match = createInitialMatchDoc({ matchId: "demo" });
    const { nextMatch, ballData, events } = applyDelivery(match, {
      eventCode: "WD",
      extraType: "wide",
      extraRuns: 1,
      runsOffBat: 0,
      isLegal: false,
      isWicket: false,
    });

    const inn = nextMatch.inningsState[0];
    assert.equal(inn.runs, 1);
    assert.equal(inn.legalBalls, 0);
    assert.equal(inn.extras.wides, 1);
    assert.equal(inn.currentOverRuns, 1);
    assert.equal(inn.battingCard[0].balls, 0);
    assert.equal(inn.bowlingCard[0].legalBalls, 0);
    assert.equal(inn.bowlingCard[0].runs, 1);
    assert.equal(ballData.l, false);
    assert.equal(ballData.s, 1);
    // Ball 1 (even a wide!) starts & locks over 1
    assert.deepEqual(events.startedOver, { cycle: 1, innings: 1, over: 1 });
    assert.equal(events.completedOver, null);
  });

  it("handles no-balls with bat runs and odd-run strike rotation without advancing legal balls", () => {
    const match = createInitialMatchDoc({ matchId: "demo" });
    const initialStriker = match.inningsState[0].strikerId;
    const initialNonStriker = match.inningsState[0].nonStrikerId;

    const { nextMatch, ballData } = applyDelivery(match, {
      eventCode: "NB",
      extraType: "no_ball",
      extraRuns: 1,
      runsOffBat: 1,
      isLegal: false,
      isWicket: false,
    });

    const inn = nextMatch.inningsState[0];
    assert.equal(inn.runs, 2);
    assert.equal(inn.legalBalls, 0);
    assert.equal(inn.extras.noBalls, 1);
    assert.equal(inn.battingCard[0].runs, 1);
    assert.equal(inn.battingCard[0].balls, 1);
    assert.equal(inn.bowlerId, match.inningsState[0].bowlerId);
    assert.equal(inn.bowlingCard[0].legalBalls, 0);
    assert.equal(inn.bowlingCard[0].runs, 2);
    assert.equal(inn.strikerId, initialNonStriker);
    assert.equal(inn.nonStrikerId, initialStriker);
    assert.equal(ballData.e, "NB");
  });

  it("handles wickets properly (credits bowler for bowled, NOT for run_out)", () => {
    let match = createInitialMatchDoc({ matchId: "demo" });
    const res1 = applyDelivery(match, {
      eventCode: "W",
      runsOffBat: 0,
      extraRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType: "bowled",
    });
    match = { ...match, ...res1.nextMatch };
    assert.equal(match.inningsState[0].wickets, 1);
    assert.equal(match.inningsState[0].bowlingCard[0].wickets, 1);
    assert.equal(match.inningsState[0].strikerId, "H03");
    assert.equal(match.inningsState[0].fallOfWickets.length, 1);

    const res2 = applyDelivery(match, {
      eventCode: "W",
      runsOffBat: 0,
      extraRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType: "run_out",
    });
    match = { ...match, ...res2.nextMatch };
    assert.equal(match.inningsState[0].wickets, 2);
    assert.equal(match.inningsState[0].bowlingCard[0].wickets, 1); // run_out NOT credited!
    assert.equal(match.inningsState[0].strikerId, "H04");
  });

  it("rotates strike and changes bowler at end of a 6-legal-ball over", () => {
    let match = createInitialMatchDoc({ matchId: "demo" });
    const openingBowler = match.inningsState[0].bowlerId;
    const opener1 = match.inningsState[0].strikerId;
    const opener2 = match.inningsState[0].nonStrikerId;

    let lastEvents;
    for (let i = 0; i < 6; i += 1) {
      const res = applyDelivery(
        match,
        { eventCode: "2", runsOffBat: 2, extraRuns: 0, isLegal: true, isWicket: false },
        { rng: () => 0.5 }
      );
      match = { ...match, ...res.nextMatch };
      lastEvents = res.events;
    }

    const inn = match.inningsState[0];
    assert.equal(inn.runs, 12);
    assert.equal(inn.legalBalls, 6);
    assert.equal(formatOvers(inn.legalBalls), "1.0");
    // 2s keep strike during over; end-of-over swaps strike once
    assert.equal(inn.strikerId, opener2);
    assert.equal(inn.nonStrikerId, opener1);
    assert.notEqual(inn.bowlerId, openingBowler);
    assert.equal(inn.lastBowlerId, openingBowler);
    assert.equal(inn.currentOverRuns, 0);
    assert.deepEqual(lastEvents.completedOver, {
      cycle: 1,
      innings: 1,
      over: 1,
      actualRuns: 12,
      isPartial: false,
    });
  });

  it("handles innings break (all out mid-over scores partial over), chase win, and cycle restart preserving lastSeq", () => {
    let match = createInitialMatchDoc({ matchId: "demo" });
    let lastEvents;

    // 10 wickets in innings 1 (4 runs scored before all out at 1.5 -> 11 balls total)
    for (let i = 0; i < 10; i += 1) {
      const res = applyDelivery(match, {
        eventCode: i === 0 ? "4" : "W",
        runsOffBat: i === 0 ? 4 : 0,
        extraRuns: 0,
        isLegal: true,
        isWicket: i !== 0,
        wicketType: "caught",
      });
      match = { ...match, ...res.nextMatch };
    }
    const finalInn1 = applyDelivery(match, {
      eventCode: "W",
      runsOffBat: 0,
      extraRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType: "bowled",
    });
    match = { ...match, ...finalInn1.nextMatch };
    lastEvents = finalInn1.events;

    assert.equal(match.status, "innings_break");
    assert.equal(match.target, 5);
    assert.equal(lastEvents.completedOver.isPartial, true);
    assert.equal(lastEvents.inningsEnded.innings, 1);

    // Advance into innings 2
    const adv = advanceMatchPhaseIfDue(match, { force: true });
    assert.equal(adv.transitioned, true);
    match = { ...match, ...adv.updates };
    assert.equal(match.status, "live");
    assert.equal(match.innings, 2);

    // Chase down target 5 with a single 6
    const winRes = applyDelivery(match, {
      eventCode: "6",
      runsOffBat: 6,
      extraRuns: 0,
      isLegal: true,
      isWicket: false,
    });
    match = { ...match, ...winRes.nextMatch };
    assert.equal(match.status, "completed");
    assert.match(match.resultText, /won by 10 wickets/);
    assert.equal(match.lastSeq, 12);

    // Auto-restart next cycle MUST preserve lastSeq!
    const restartUpdates = createNextCycleFields(match);
    match = { ...match, ...restartUpdates };
    assert.equal(match.cycle, 2);
    assert.equal(match.innings, 1);
    assert.equal(match.status, "live");
    assert.equal(match.lastSeq, 12); // strictly preserved!
  });

  it("handles batting-first win by runs and tie results cleanly", () => {
    // Batting-first win
    let match = createInitialMatchDoc({ matchId: "demo" });
    match.target = 10;
    match.innings = 2;
    match.status = "live";
    match.inningsState = [
      { ...match.inningsState[0], runs: 9, wickets: 10, legalBalls: 120 },
      { ...match.inningsState[0], innings: 2, battingTeamKey: "away", bowlingTeamKey: "home", strikerId: "A01", nonStrikerId: "A02", bowlerId: "H08", runs: 0, wickets: 9, legalBalls: 0, battingCard: [{ playerId: "A01", runs: 0, balls: 0, fours: 0, sixes: 0, isOut: false, dismissal: null }], bowlingCard: [{ playerId: "H08", legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0 }] },
    ];
    const winByRuns = applyDelivery(match, {
      eventCode: "W",
      runsOffBat: 0,
      extraRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType: "lbw",
    });
    assert.equal(winByRuns.nextMatch.status, "completed");
    assert.match(winByRuns.nextMatch.resultText, /won by 9 runs/);

    // Tie result
    match.inningsState[1].runs = 9;
    const tie = applyDelivery(match, {
      eventCode: "W",
      runsOffBat: 0,
      extraRuns: 0,
      isLegal: true,
      isWicket: true,
      wicketType: "stumped",
    });
    assert.equal(tie.nextMatch.status, "completed");
    assert.equal(tie.nextMatch.resultText, "Match tied");
  });

  it("ends innings 1 exactly at 20.0 legal overs", () => {
    let match = createInitialMatchDoc({ matchId: "demo" });
    for (let i = 0; i < MAX_OVERS * 6; i += 1) {
      const res = applyDelivery(match, {
        eventCode: "1",
        runsOffBat: 1,
        extraRuns: 0,
        isLegal: true,
        isWicket: false,
      });
      match = { ...match, ...res.nextMatch };
    }
    assert.equal(match.status, "innings_break");
    assert.equal(match.inningsState[0].runs, 120);
    assert.equal(match.inningsState[0].legalBalls, 120);
    assert.equal(match.target, 121);
  });
});

describe("Prediction bucket mapping & scoring (symmetric adjacent-bucket assumption)", () => {
  it("maps runs to exact buckets", () => {
    assert.equal(getBucketForRuns(0), "0-5");
    assert.equal(getBucketForRuns(5), "0-5");
    assert.equal(getBucketForRuns(6), "6-10");
    assert.equal(getBucketForRuns(10), "6-10");
    assert.equal(getBucketForRuns(11), "11+");
    assert.equal(getBucketForRuns(28), "11+");
  });

  it("scores all 9 predicted × actual combinations (10 exact, 3 adjacent, 0 far)", () => {
    // Actual 0-5
    assert.equal(calculatePredictionPoints("0-5", "0-5"), 10);
    assert.equal(calculatePredictionPoints("6-10", "0-5"), 3);
    assert.equal(calculatePredictionPoints("11+", "0-5"), 0);

    // Actual 6-10 (symmetric adjacent!)
    assert.equal(calculatePredictionPoints("0-5", "6-10"), 3);
    assert.equal(calculatePredictionPoints("6-10", "6-10"), 10);
    assert.equal(calculatePredictionPoints("11+", "6-10"), 3);

    // Actual 11+
    assert.equal(calculatePredictionPoints("0-5", "11+"), 0);
    assert.equal(calculatePredictionPoints("6-10", "11+"), 3);
    assert.equal(calculatePredictionPoints("11+", "11+"), 10);
  });
});
