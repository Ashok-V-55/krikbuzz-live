import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import { getEnvConfig } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { rejectNoSqlInjection } from "./middleware/validate.js";
import authRoutes from "./routes/auth.js";
import healthRoutes from "./routes/health.js";
import { createMatchRouter } from "./routes/matches.js";

export function createApp({
  clientDistDir,
  scheduler = null,
  aiAdapter = null,
  commentaryWorker = null,
  redisBridge = null,
  pushService = null,
  onChatMessage = null,
} = {}) {
  const config = getEnvConfig();
  const app = express();

  app.disable("x-powered-by");
  if (config.trustProxy) {
    app.set("trust proxy", config.trustProxy);
  }
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          connectSrc: ["'self'", "ws:", "wss:"],
          fontSrc: ["'self'", "https:", "data:"],
          styleSrc: ["'self'", "https:", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          scriptSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'self'"],
        },
      },
    })
  );

  if (config.clientOrigins.length > 0) {
    app.use(
      cors({
        origin: config.clientOrigins,
        credentials: false,
      })
    );
  }

  app.use(express.json({ limit: "64kb" }));
  app.use(rejectNoSqlInjection);

  app.use("/api/health", healthRoutes);
  app.use("/api/auth", authRoutes);
  app.get("/api/ai/status", (_req, res) => {
    res.status(200).json({
      provider: aiAdapter?.providerName || "disabled",
      configured: Boolean(aiAdapter?.isConfigured),
      quota: aiAdapter?.getQuotaSnapshot ? aiAdapter.getQuotaSnapshot() : null,
      commentary: commentaryWorker ? commentaryWorker.getStats() : null,
    });
  });
  app.get("/api/cluster/status", (_req, res) => {
    res.status(200).json({
      instanceId: redisBridge?.instanceId || scheduler?.ownerId || "single",
      isSimLeader: scheduler ? scheduler.isLeader("demo") : false,
      redis: redisBridge ? redisBridge.getStatus() : { enabled: false, connected: false },
    });
  });
  app.get("/api/push/public-key", (_req, res) => {
    const publicKey = pushService?.getPublicKey ? pushService.getPublicKey() : null;
    res.status(200).json({
      enabled: Boolean(pushService?.enabled && publicKey),
      publicKey,
    });
  });
  app.use(
    "/api/matches",
    createMatchRouter({ scheduler, aiAdapter, pushService, onChatMessage })
  );

  // Serve built React/Vite SPA on the same origin when present
  const staticDir = clientDistDir || config.clientDistDir;
  const indexHtmlPath = path.join(staticDir, "index.html");
  if (fs.existsSync(indexHtmlPath)) {
    app.use(
      express.static(staticDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith("/sw.js")) {
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
            res.setHeader("Service-Worker-Allowed", "/");
          } else if (filePath.endsWith(".webmanifest")) {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.get(/^\/(?!api\/|ws$).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(indexHtmlPath);
    });
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
