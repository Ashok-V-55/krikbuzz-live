import { Router } from "express";
import { getDbStateName, isDbConnected } from "../db/connection.js";

const router = Router();

router.get("/", (_req, res) => {
  if (!isDbConnected()) {
    return res.status(503).json({
      status: "degraded",
      db: getDbStateName(),
    });
  }
  return res.status(200).json({ status: "ok" });
});

export default router;
