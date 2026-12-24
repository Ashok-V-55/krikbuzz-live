import mongoose from "mongoose";

export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"];

const predictionSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true, min: 1 },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true, trim: true },
    innings: { type: Number, enum: [1, 2], required: true },
    over: { type: Number, required: true, min: 1, max: 20 },
    bucket: { type: String, enum: PREDICTION_BUCKETS, required: true },
    status: {
      type: String,
      enum: ["open", "locked", "scored", "voided"],
      default: "open",
      required: true,
    },
    lockedAt: { type: Date, default: null },
    actualRuns: { type: Number, default: null },
    actualBucket: { type: String, enum: [...PREDICTION_BUCKETS, null], default: null },
    pointsAwarded: { type: Number, enum: [0, 3, 10, null], default: null },
    scoredAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Database-level uniqueness: strictly one prediction per fan per over per match cycle
predictionSchema.index(
  { matchId: 1, cycle: 1, userId: 1, innings: 1, over: 1 },
  { unique: true }
);

// Fast lookup for atomic over-start lock & over-end scoring
predictionSchema.index({ matchId: 1, cycle: 1, innings: 1, over: 1, status: 1 });

export const Prediction =
  mongoose.models.Prediction || mongoose.model("Prediction", predictionSchema);
