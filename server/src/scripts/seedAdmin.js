import bcrypt from "bcrypt";
import { getEnvConfig } from "../config/env.js";
import { connectDB, disconnectDB } from "../db/connection.js";
import { User } from "../models/User.js";

async function seedAdmin() {
  const config = getEnvConfig();
  const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD || "";
  const name = (process.env.ADMIN_NAME || "Match Admin").trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("ADMIN_EMAIL must be set to a valid email address.");
  }
  if (password.length < 12) {
    throw new Error("ADMIN_PASSWORD must be at least 12 characters long.");
  }

  await connectDB(config.mongoUri);
  const passwordHash = await bcrypt.hash(password, config.bcryptRounds);

  const admin = await User.findOneAndUpdate(
    { email },
    {
      $set: {
        email,
        passwordHash,
        name,
        role: "admin",
      },
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  );

  console.log(`[seed] Admin account ready: ${admin.email} (role: ${admin.role})`);
}

seedAdmin()
  .catch((err) => {
    console.error("[seed] Failed:", err?.message || err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDB();
  });
