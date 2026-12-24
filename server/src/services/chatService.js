import { ChatMessage } from "../models/ChatMessage.js";
import { Match } from "../models/Match.js";
import { moderateChatMessage } from "../ai/moderation.js";
import { sanitizePlainText } from "../ai/jsonParse.js";
import { AppError } from "../utils/errors.js";

export function serializeChatMessage(doc) {
  return {
    id: doc._id.toString(),
    matchId: doc.matchId,
    cycle: doc.cycle,
    userId: doc.userId.toString(),
    userName: doc.userName,
    userRole: doc.userRole,
    text: doc.text,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
  };
}

export async function listChatMessages(matchId, { limit = 50 } = {}) {
  const exists = await Match.exists({ _id: matchId });
  if (!exists) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }

  const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 100);
  const docs = await ChatMessage.find({ matchId })
    .sort({ createdAt: -1 })
    .limit(safeLimit)
    .lean();
  docs.reverse();

  return docs.map(serializeChatMessage);
}

export async function postChatMessage({ matchId, user, text, aiAdapter, onChatMessage = null }) {
  const match = await Match.findById(matchId).lean();
  if (!match) {
    throw new AppError(404, `Match "${matchId}" not found.`, "MATCH_NOT_FOUND");
  }

  const cleaned = sanitizePlainText(text, 301);
  if (cleaned.length < 1 || cleaned.length > 300) {
    throw new AppError(400, "Chat message must be between 1 and 300 characters.", "VALIDATION_ERROR");
  }

  // Genuine AI moderation (fail-closed 503 if unavailable, 422 if abusive)
  const mod = await moderateChatMessage(aiAdapter, cleaned);
  if (!mod.allowed) {
    throw new AppError(
      422,
      mod.reason || "Message blocked by AI moderation.",
      "CHAT_MODERATION_BLOCKED",
      { category: mod.category }
    );
  }

  // Identity strictly from server-verified `user` (never from request body)
  const created = await ChatMessage.create({
    matchId,
    cycle: match.cycle,
    userId: user.id,
    userName: user.name,
    userRole: user.role,
    text: cleaned,
    moderation: {
      status: "approved",
      provider: mod.provider,
      model: mod.model,
    },
  });

  const message = serializeChatMessage(created.toObject());
  if (onChatMessage) {
    onChatMessage(matchId, message);
  }
  return message;
}
