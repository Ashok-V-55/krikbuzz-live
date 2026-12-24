import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { createRateLimiter } from "../middleware/rateLimit.js";
import { validateLogin, validateSignup } from "../middleware/validate.js";
import { login, signup } from "../services/authService.js";

const router = Router();

const authLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 30,
  message: "Too many authentication attempts. Please try again shortly.",
});

router.post("/signup", authLimiter, validateSignup, async (req, res, next) => {
  try {
    const result = await signup(req.validatedBody);
    return res.status(201).json(result);
  } catch (err) {
    return next(err);
  }
});

router.post("/login", authLimiter, validateLogin, async (req, res, next) => {
  try {
    const result = await login(req.validatedBody);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
});

router.get("/me", requireAuth, (req, res) => {
  return res.status(200).json({ user: req.user });
});

export default router;
