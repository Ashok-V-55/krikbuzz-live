import mongoose from "mongoose";

/**
 * Compact persistent ball log (NO TTL index — preserves full replay contract).
 * Short stored keys + player IDs resolved via `matches.teams` keep 1.16M balls
 * (~39 days at 2.9s/ball) well under MongoDB Atlas M0's 512 MB limit.
 */
const ballSchema = new mongoose.Schema(
  {
    m: { type: String, required: true, alias: "matchId" },
    c: { type: Number, required: true, min: 1, alias: "cycle" },
    s: { type: Number, required: true, min: 1, alias: "seq" },
    i: { type: Number, enum: [1, 2], required: true, alias: "innings" },
    o: { type: Number, required: true, min: 1, max: 20, alias: "over" },
    b: { type: Number, required: true, min: 0, max: 6, alias: "ballInOver" },
    l: { type: Boolean, required: true, alias: "isLegal" },
    e: {
      type: String,
      enum: ["0", "1", "2", "3", "4", "6", "W", "WD", "NB"],
      required: true,
      alias: "eventCode",
    },
    rb: { type: Number, required: true, min: 0, max: 6, alias: "runsOffBat" },
    ex: { type: Number, required: true, min: 0, max: 6, alias: "extraRuns" },
    xt: { type: String, enum: ["wide", "no_ball", null], default: null, alias: "extraType" },
    w: { type: Boolean, required: true, alias: "isWicket" },
    wt: { type: String, default: null, alias: "wicketType" },
    p: { type: String, required: true, alias: "batterId" },
    bw: { type: String, required: true, alias: "bowlerId" },
    // [runs, wickets, legalBalls, overRuns]
    sa: { type: [Number], required: true, alias: "scoreAfterCompact" },
    // Honest AI commentary metadata (never fake templates disguised as AI)
    cm: { type: String, default: null, alias: "commentary" },
    cs: {
      type: String,
      enum: ["pending", "ready", "unavailable"],
      default: "pending",
      alias: "commentaryStatus",
    },
    cp: { type: String, default: null, alias: "commentaryProvider" },
    md: { type: String, default: null, alias: "commentaryModel" },
    // Transient lease fields for distributed pending-commentary recovery ($unset on finish)
    cl: { type: String, alias: "commentaryLeaseOwner" },
    ce: { type: Date, alias: "commentaryLeaseUntil" },
    t: { type: Date, default: Date.now, alias: "createdAt" },
  },
  {
    versionKey: false,
    timestamps: false,
  }
);

// Single primary unique index guarantees zero duplicate seq numbers & fast ordered replay
ballSchema.index({ m: 1, s: 1 }, { unique: true });

// Tiny partial index covering only balls awaiting AI commentary recovery
ballSchema.index(
  { cs: 1, t: 1 },
  { partialFilterExpression: { cs: "pending" } }
);

export const Ball = mongoose.models.Ball || mongoose.model("Ball", ballSchema);
