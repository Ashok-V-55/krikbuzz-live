import mongoose from "mongoose";

const inningsSummarySchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true, min: 1 },
    innings: { type: Number, enum: [1, 2], required: true },
    teamName: { type: String, required: true },
    scoreText: { type: String, required: true },
    highlights: { type: [String], default: [] },
    statsSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
    status: {
      type: String,
      enum: ["ready", "unavailable"],
      required: true,
    },
    provider: { type: String, default: null },
    model: { type: String, default: null },
    errorReason: { type: String, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

inningsSummarySchema.index({ matchId: 1, cycle: 1, innings: 1 }, { unique: true });

export const InningsSummary =
  mongoose.models.InningsSummary || mongoose.model("InningsSummary", inningsSummarySchema);
