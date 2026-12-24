import { AppError } from "../utils/errors.js";

export function notFoundHandler(_req, res) {
  res.status(404).json({
    error: "Route not found.",
    code: "NOT_FOUND",
  });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    const body = { error: err.message, code: err.code };
    if (err.details !== undefined) {
      body.details = err.details;
    }
    return res.status(err.statusCode).json(body);
  }

  // Invalid JSON body from express.json()
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return res.status(400).json({
      error: "Malformed JSON request body.",
      code: "INVALID_JSON",
    });
  }

  if (err?.type === "entity.too.large") {
    return res.status(413).json({
      error: "Request payload too large.",
      code: "PAYLOAD_TOO_LARGE",
    });
  }

  // Mongo duplicate key error
  if (err?.code === 11000) {
    return res.status(409).json({
      error: "A resource with this unique value already exists.",
      code: "CONFLICT",
    });
  }

  // Mongoose validation error
  if (err?.name === "ValidationError") {
    return res.status(400).json({
      error: "Validation failed.",
      code: "VALIDATION_ERROR",
    });
  }

  if (err?.name === "CastError") {
    return res.status(400).json({
      error: "Invalid identifier format.",
      code: "INVALID_ID",
    });
  }

  if (err?.name === "JsonWebTokenError" || err?.name === "TokenExpiredError") {
    return res.status(401).json({
      error: "Invalid or expired authentication token.",
      code: "UNAUTHORIZED",
    });
  }

  console.error("[error]", err?.name || "Error", err?.message || err);
  return res.status(500).json({
    error: "Internal server error.",
    code: "INTERNAL_ERROR",
  });
}
