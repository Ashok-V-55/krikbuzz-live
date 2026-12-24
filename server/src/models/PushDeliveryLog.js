import mongoose from "mongoose";

/**
 * Distributed idempotency log for wicket push notifications (B1).
 * Unique `{ matchId, seq }` guarantees at most ONE push fan-out per wicket
 * across multiple Redis-connected server instances and failovers.
 * 30-day TTL keeps this lightweight telemetry collection tiny (unrelated to `balls`).
 */
const pushDeliveryLogSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    seq: { type: Number, required: true, min: 1 },
    eventType: { type: String, enum: ["wicket"], default: "wicket" },
    instanceId: { type: String, required: true },
    sentCount: { type: Number, default: 0 },
    failedCount: { type: Number, default: 0 },
    prunedCount: { type: Number, default: 0 },
    createdAt: { type: Date, default: Date.now },
  },
  {
    versionKey: false,
    timestamps: false,
  }
);

pushDeliveryLogSchema.index({ matchId: 1, seq: 1 }, { unique: true });
pushDeliveryLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export const PushDeliveryLog =
  mongoose.models.PushDeliveryLog ||
  mongoose.model("PushDeliveryLog", pushDeliveryLogSchema);
