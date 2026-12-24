import mongoose from "mongoose";
import { getEnvConfig } from "../config/env.js";
import { supportsTransactions } from "./connection.js";
import { AppError } from "../utils/errors.js";

/**
 * Runs `work(session)` inside a MongoDB multi-document ACID transaction when
 * connected to a replica set / Atlas cluster.
 *
 * Production safety rule: NEVER fall back to non-transactional writes in
 * production because partial commits across match/ball/prediction documents
 * can compromise sequence or scoring consistency.
 */
export async function withTransaction(work) {
  if (supportsTransactions()) {
    const session = await mongoose.startSession();
    try {
      let result;
      await session.withTransaction(
        async () => {
          result = await work(session);
        },
        {
          readConcern: { level: "snapshot" },
          writeConcern: { w: "majority" },
        }
      );
      return result;
    } finally {
      await session.endSession();
    }
  }

  const { isProd } = getEnvConfig();
  if (isProd) {
    throw new AppError(
      503,
      "Transactional MongoDB replica set is required in production.",
      "TRANSACTIONS_REQUIRED"
    );
  }

  // Non-production standalone dev fallback (guarded by unique indexes + atomic updates).
  return work(null);
}
