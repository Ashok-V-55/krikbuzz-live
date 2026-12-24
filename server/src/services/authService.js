import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { getEnvConfig } from "../config/env.js";
import { User } from "../models/User.js";
import { AppError } from "../utils/errors.js";

// Precomputed valid bcrypt hash used to equalize timing when email is not found.
const DUMMY_HASH = "$2b$10$CwTycUXWue0Thq9StjUM0uJ8uW/m8S6S6hN1B9lA6r4n2a9n9r6Xy";

export function signToken(user) {
  const { jwtSecret, jwtExpiresIn } = getEnvConfig();
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      email: user.email,
    },
    jwtSecret,
    {
      algorithm: "HS256",
      expiresIn: jwtExpiresIn,
    }
  );
}

export async function signup({ email, password, name }) {
  const normalizedEmail = email.trim().toLowerCase();
  const existing = await User.exists({ email: normalizedEmail });
  if (existing) {
    throw new AppError(409, "An account with this email already exists.", "EMAIL_EXISTS");
  }

  const { bcryptRounds } = getEnvConfig();
  const passwordHash = await bcrypt.hash(password, bcryptRounds);

  let userDoc;
  try {
    userDoc = await User.create({
      email: normalizedEmail,
      passwordHash,
      name: name.trim(),
      role: "fan", // Server-enforced: signup can NEVER create an admin.
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw new AppError(409, "An account with this email already exists.", "EMAIL_EXISTS");
    }
    throw err;
  }

  const user = userDoc.toPublicUser();
  const token = signToken(user);
  return { token, user };
}

export async function login({ email, password }) {
  const normalizedEmail = email.trim().toLowerCase();
  const userDoc = await User.findOne({ email: normalizedEmail }).select("+passwordHash");

  if (!userDoc) {
    await bcrypt.compare(password, DUMMY_HASH);
    throw new AppError(401, "Invalid email or password.", "INVALID_CREDENTIALS");
  }

  const passwordMatches = await bcrypt.compare(password, userDoc.passwordHash);
  if (!passwordMatches) {
    throw new AppError(401, "Invalid email or password.", "INVALID_CREDENTIALS");
  }

  const user = userDoc.toPublicUser();
  const token = signToken(user);
  return { token, user };
}
