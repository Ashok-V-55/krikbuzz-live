import mongoose from "mongoose";

const chatMessageSchema = new mongoose.Schema(
  {
    matchId: { type: String, required: true },
    cycle: { type: Number, required: true, min: 1 },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true, trim: true, maxlength: 60 },
    userRole: { type: String, enum: ["fan", "admin"], required: true },
    text: { type: String, required: true, trim: true, minlength: 1, maxlength: 300 },
    moderation: {
      status: { type: String, enum: ["approved"], default: "approved", required: true },
      provider: { type: String, required: true },
      model: { type: String, required: true },
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

chatMessageSchema.index({ matchId: 1, createdAt: -1 });

export const ChatMessage =
  mongoose.models.ChatMessage || mongoose.model("ChatMessage", chatMessageSchema);
