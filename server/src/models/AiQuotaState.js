import mongoose from "mongoose";

const aiQuotaStateSchema = new mongoose.Schema(
  {
    model: { type: String, required: true },
    day: { type: String, required: true }, // UTC YYYY-MM-DD
    dayCount: { type: Number, default: 0, required: true },
    cooldownUntil: { type: Date, default: null },
    lastStatus: { type: Number, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

aiQuotaStateSchema.index({ model: 1, day: 1 }, { unique: true });

export const AiQuotaState =
  mongoose.models.AiQuotaState || mongoose.model("AiQuotaState", aiQuotaStateSchema);
