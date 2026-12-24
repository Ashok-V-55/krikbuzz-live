import dns from "node:dns";
import mongoose from "mongoose";

let transactionSupport = false;

export async function connectDB(uri) {
  if (!uri) {
    throw new Error("MONGODB_URI is required to connect to MongoDB.");
  }

  // Optional workaround for local Windows/router DNS stubs that refuse c-ares SRV queries
  const customDns = (process.env.DNS_SERVERS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (customDns.length > 0) {
    dns.setServers(customDns);
  }

  mongoose.set("strictQuery", true);

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    maxPoolSize: 20,
    autoIndex: process.env.NODE_ENV !== "production",
  });

  transactionSupport = await detectTransactionSupport();
  return mongoose.connection;
}

async function detectTransactionSupport() {
  try {
    const admin = mongoose.connection.db?.admin();
    if (!admin) return false;
    const hello = await admin.command({ hello: 1 });
    return Boolean(hello.setName || hello.msg === "isdbgrid");
  } catch {
    return false;
  }
}

export function supportsTransactions() {
  return transactionSupport;
}

export function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

export function getDbStateName() {
  const states = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
  };
  return states[mongoose.connection.readyState] || "unknown";
}

export async function disconnectDB() {
  transactionSupport = false;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
