import mongoose from "mongoose";

const leaderboardEntrySchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true, trim: true },
    totalPoints: { type: Number, default: 0, required: true },
    exactHits: { type: Number, default: 0, required: true },
    adjacentHits: { type: Number, default: 0, required: true },
    predictionsScored: { type: Number, default: 0, required: true },
    lastScoredAt: { type: Date, default: Date.now },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

leaderboardEntrySchema.index({ matchId: 1, userId: 1 }, { unique: true });
leaderboardEntrySchema.index({
  matchId: 1,
  totalPoints: -1,
  exactHits: -1,
  lastScoredAt: 1,
});

export const LeaderboardEntry =
  mongoose.models.LeaderboardEntry ||
  mongoose.model("LeaderboardEntry", leaderboardEntrySchema);
