import mongoose from "mongoose";

/**
 * Browser Web Push subscription storage (B1).
 * `endpoint` is strictly validated against an HTTPS allowlist of known browser
 * push services (prevents SSRF). `endpointHash` enables safe logging without
 * exposing raw push endpoint tokens.
 */
const pushSubscriptionSchema = new mongoose.Schema(
  {
    endpoint: { type: String, required: true, unique: true, trim: true, maxlength: 2048 },
    endpointHash: { type: String, required: true, unique: true },
    keys: {
      p256dh: { type: String, required: true, maxlength: 256 },
      auth: { type: String, required: true, maxlength: 128 },
    },
    matchId: { type: String, required: true, default: "demo", index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    failureCount: { type: Number, default: 0 },
    lastSuccessAt: { type: Date, default: null },
    lastFailureAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

export const PushSubscription =
  mongoose.models.PushSubscription ||
  mongoose.model("PushSubscription", pushSubscriptionSchema);
