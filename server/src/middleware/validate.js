import { AppError } from "../utils/errors.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function hasForbiddenMongoKeys(value, depth = 0) {
  if (depth > 8 || value === null || typeof value !== "object") {
    return false;
  }

  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenMongoKeys(item, depth + 1));
  }

  for (const key of Object.keys(value)) {
    if (key.startsWith("$") || key.includes(".") || FORBIDDEN_KEYS.has(key)) {
      return true;
    }
    if (hasForbiddenMongoKeys(value[key], depth + 1)) {
      return true;
    }
  }

  return false;
}

export function rejectNoSqlInjection(req, _res, next) {
  if (
    hasForbiddenMongoKeys(req.body) ||
    hasForbiddenMongoKeys(req.query) ||
    hasForbiddenMongoKeys(req.params)
  ) {
    return next(new AppError(400, "Invalid characters in request input.", "INVALID_INPUT"));
  }
  return next();
}

export function validateSignup(req, _res, next) {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return next(new AppError(400, "Request body must be a JSON object.", "VALIDATION_ERROR"));
  }

  const { email, password, name } = body;

  if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim()) || email.trim().length > 254) {
    return next(new AppError(400, "A valid email address is required.", "VALIDATION_ERROR"));
  }

  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    return next(
      new AppError(400, "Password must be between 8 and 128 characters.", "VALIDATION_ERROR")
    );
  }

  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 60) {
    return next(new AppError(400, "Name must be between 2 and 60 characters.", "VALIDATION_ERROR"));
  }

  // Strict allowlist: never forward any client-supplied `role` or extra fields.
  req.validatedBody = {
    email: email.trim().toLowerCase(),
    password,
    name: name.trim(),
  };

  return next();
}

export function validateLogin(req, _res, next) {
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return next(new AppError(400, "Request body must be a JSON object.", "VALIDATION_ERROR"));
  }

  const { email, password } = body;

  if (typeof email !== "string" || !EMAIL_REGEX.test(email.trim()) || email.trim().length > 254) {
    return next(new AppError(400, "A valid email address is required.", "VALIDATION_ERROR"));
  }

  if (typeof password !== "string" || password.length < 1 || password.length > 128) {
    return next(new AppError(400, "Password is required.", "VALIDATION_ERROR"));
  }

  req.validatedBody = {
    email: email.trim().toLowerCase(),
    password,
  };

  return next();
}
