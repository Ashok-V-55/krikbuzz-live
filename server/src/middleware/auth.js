import jwt from "jsonwebtoken";
import { getEnvConfig } from "../config/env.js";
import { User } from "../models/User.js";
import { AppError } from "../utils/errors.js";

export function parseBearerToken(authHeader) {
  if (typeof authHeader !== "string" || !authHeader) {
    return null;
  }
  const parts = authHeader.split(" ");
  if (parts.length !== 2 || parts[0] !== "Bearer" || !parts[1]) {
    return undefined; // malformed header
  }
  return parts[1];
}

async function verifyAndLoadUser(token) {
  const { jwtSecret } = getEnvConfig();
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret, { algorithms: ["HS256"] });
  } catch {
    throw new AppError(401, "Invalid or expired authentication token.", "UNAUTHORIZED");
  }

  if (!payload || typeof payload.sub !== "string") {
    throw new AppError(401, "Invalid authentication token payload.", "UNAUTHORIZED");
  }

  const user = await User.findById(payload.sub);
  if (!user) {
    throw new AppError(401, "User account no longer exists.", "UNAUTHORIZED");
  }

  return user.toPublicUser();
}

export async function requireAuth(req, _res, next) {
  try {
    const token = parseBearerToken(req.headers.authorization);
    if (!token) {
      return next(new AppError(401, "Authentication required.", "UNAUTHORIZED"));
    }
    req.user = await verifyAndLoadUser(token);
    return next();
  } catch (err) {
    return next(err);
  }
}

export async function optionalAuth(req, _res, next) {
  try {
    const token = parseBearerToken(req.headers.authorization);
    if (token === null) {
      req.user = null;
      return next();
    }
    if (token === undefined) {
      return next(new AppError(401, "Malformed Authorization header.", "UNAUTHORIZED"));
    }
    req.user = await verifyAndLoadUser(token);
    return next();
  } catch (err) {
    return next(err);
  }
}
