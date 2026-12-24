import mongoose from "mongoose";

const playerSchema = new mongoose.Schema(
  {
    id: { type: String, required: true },
    name: { type: String, required: true },
    role: { type: String, enum: ["bat", "all", "wk", "bowl"], required: true },
  },
  { _id: false }
);

const teamSchema = new mongoose.Schema(
  {
    code: { type: String, required: true },
    name: { type: String, required: true },
    shortName: { type: String, required: true },
    color: { type: String, required: true },
    players: { type: [playerSchema], required: true },
  },
  { _id: false }
);

const battingEntrySchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    runs: { type: Number, default: 0 },
    balls: { type: Number, default: 0 },
    fours: { type: Number, default: 0 },
    sixes: { type: Number, default: 0 },
    isOut: { type: Boolean, default: false },
    dismissal: { type: String, default: null },
  },
  { _id: false }
);

const bowlingEntrySchema = new mongoose.Schema(
  {
    playerId: { type: String, required: true },
    legalBalls: { type: Number, default: 0 },
    runs: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    wides: { type: Number, default: 0 },
    noBalls: { type: Number, default: 0 },
  },
  { _id: false }
);

const fallOfWicketSchema = new mongoose.Schema(
  {
    wicket: { type: Number, required: true },
    score: { type: Number, required: true },
    overLabel: { type: String, required: true },
    batterId: { type: String, required: true },
  },
  { _id: false }
);

const inningsStateSchema = new mongoose.Schema(
  {
    innings: { type: Number, enum: [1, 2], required: true },
    battingTeamKey: { type: String, enum: ["home", "away"], required: true },
    bowlingTeamKey: { type: String, enum: ["home", "away"], required: true },
    runs: { type: Number, default: 0 },
    wickets: { type: Number, default: 0 },
    legalBalls: { type: Number, default: 0 },
    extras: {
      wides: { type: Number, default: 0 },
      noBalls: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    currentStartedOver: { type: Number, default: 0 }, // 0 before ball 1; k once ball 1 of over k bowled
    currentOverRuns: { type: Number, default: 0 },
    overRuns: { type: [Number], default: [] }, // index (over-1) -> total runs in that over
    strikerId: { type: String, required: true },
    nonStrikerId: { type: String, required: true },
    bowlerId: { type: String, required: true },
    lastBowlerId: { type: String, default: null },
    nextBatterIdx: { type: Number, default: 2 },
    battingCard: { type: [battingEntrySchema], default: [] },
    bowlingCard: { type: [bowlingEntrySchema], default: [] },
    fallOfWickets: { type: [fallOfWicketSchema], default: [] },
    recentEvents: { type: [String], default: [] },
  },
  { _id: false }
);

const matchSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true }, // "demo"
    title: { type: String, required: true },
    venue: { type: String, default: "Night Pavilion Stadium" },
    format: { type: String, default: "T20" },
    maxOvers: { type: Number, default: 20 },
    status: {
      type: String,
      enum: ["live", "innings_break", "completed"],
      default: "live",
      required: true,
    },
    cycle: { type: Number, default: 1, min: 1, required: true },
    lastSeq: { type: Number, default: 0, min: 0, required: true },
    appliedSeq: { type: Number, default: 0, min: 0, required: true },
    innings: { type: Number, enum: [1, 2], default: 1, required: true },
    teams: {
      home: { type: teamSchema, required: true },
      away: { type: teamSchema, required: true },
    },
    tossText: { type: String, default: "Deccan Royals won the toss and elected to bat first." },
    target: { type: Number, default: null },
    resultText: { type: String, default: null },
    inningsBreakUntil: { type: Date, default: null },
    nextCycleAt: { type: Date, default: null },
    inningsState: { type: [inningsStateSchema], default: [] },
    simConfig: {
      autoRun: { type: Boolean, default: true },
      intervalMs: { type: Number, default: 2900 },
    },
    simLease: {
      ownerId: { type: String, default: null },
      expiresAt: { type: Date, default: null },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

matchSchema.index({ status: 1 });
matchSchema.index({ "simLease.expiresAt": 1 });

export const Match = mongoose.models.Match || mongoose.model("Match", matchSchema);
