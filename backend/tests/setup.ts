import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, afterAll } from "vitest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";

// 1. Establish deterministic test environment immediately at module top-level
process.env.NODE_ENV = "test";
delete process.env.MONGO_URL;
process.env.ACCESS_SECRET = "test-jwt-secret-phase1-validation-only";

// 2. Set deterministic MongoDB binary download cache directory
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const binaryCacheDir = path.resolve(__dirname, "../node_modules/.cache/mongodb-binaries");
process.env.MONGOMS_DOWNLOAD_DIR = binaryCacheDir;

let mongoMemoryServer: MongoMemoryServer | null = null;

/**
 * Strictly parses and validates query parameters from a candidate test MongoDB URI.
 * - Recognizes both '&' and ';' as parameter delimiters.
 * - Evaluates option keys case-insensitively.
 * - Rejects empty parameter segments (e.g., '&&' or ';;').
 * - Safely handles URL decoding errors.
 * - Permits ONLY the single approved option: 'directConnection=true'.
 * - Rejects duplicate 'directConnection' options, including case variants.
 * - Requires the value of 'directConnection' to be strictly 'true'.
 * - Rejects all other options (proxyHost, proxyPort, tls, replicaSet, loadBalanced, etc.).
 *
 * Returns true if 'directConnection=true' was present, false if query string was empty.
 */
function parseAndValidateTestQueryParams(queryPart: string): boolean {
  if (!queryPart || queryPart.trim() === "") {
    return false;
  }

  const segments = queryPart.split(/[&;]/);
  let directConnectionCount = 0;

  for (const segment of segments) {
    if (!segment || segment.trim() === "") {
      throw new Error(
        `DATABASE SAFETY VIOLATION: Empty query parameter segment detected in test URI.`,
      );
    }

    const eqIndex = segment.indexOf("=");
    if (eqIndex === -1) {
      throw new Error(
        `DATABASE SAFETY VIOLATION: Query parameter '${segment}' is missing a value assignment.`,
      );
    }

    const rawKey = segment.slice(0, eqIndex);
    const rawVal = segment.slice(eqIndex + 1);

    let key: string;
    let val: string;
    try {
      key = decodeURIComponent(rawKey).trim().toLowerCase();
      val = decodeURIComponent(rawVal).trim();
    } catch (decodeErr) {
      throw new Error(
        `DATABASE SAFETY VIOLATION: Malformed URL encoding in query parameters: ${(decodeErr as Error).message}`,
      );
    }

    if (key === "directconnection") {
      directConnectionCount++;
      if (directConnectionCount > 1) {
        throw new Error(
          `DATABASE SAFETY VIOLATION: Duplicate 'directConnection' parameter detected in test URI (including case variants).`,
        );
      }
      if (val !== "true") {
        throw new Error(
          `DATABASE SAFETY VIOLATION: 'directConnection' parameter value must be exactly 'true'. Received: '${val}'.`,
        );
      }
    } else {
      throw new Error(
        `DATABASE SAFETY VIOLATION: Unapproved query parameter '${rawKey}' detected in test URI. Test connections strictly allow only 'directConnection=true'. Prohibited options include proxyHost, proxyPort, replicaSet, tls, loadBalanced, etc.`,
      );
    }
  }

  return directConnectionCount === 1;
}

/**
 * Validates that the MongoDB URI connects strictly to loopback 127.0.0.1
 * and meets all security invariants before any connection is attempted.
 */
export const validateTestUri = (uri: string): void => {
  if (!uri.startsWith("mongodb://")) {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Test connection URI must use 'mongodb://' protocol. Received: '${uri}'. Protocol 'mongodb+srv://' is strictly prohibited.`,
    );
  }

  // Strip protocol prefix
  const withoutProtocol = uri.slice("mongodb://".length);

  // Separate authority from path and query
  const slashIndex = withoutProtocol.indexOf("/");
  const questionIndex = withoutProtocol.indexOf("?");
  let authorityEnd = withoutProtocol.length;

  if (slashIndex !== -1 && questionIndex !== -1) {
    authorityEnd = Math.min(slashIndex, questionIndex);
  } else if (slashIndex !== -1) {
    authorityEnd = slashIndex;
  } else if (questionIndex !== -1) {
    authorityEnd = questionIndex;
  }

  const authority = withoutProtocol.slice(0, authorityEnd);

  // Reject comma-separated multi-host connection strings
  if (authority.includes(",")) {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Multiple seed hosts are strictly prohibited. Received: '${authority}'.`,
    );
  }

  // Strip credentials if present
  const atIndex = authority.lastIndexOf("@");
  const hostAndPort = atIndex !== -1 ? authority.slice(atIndex + 1) : authority;

  // Split host and port
  const colonIndex = hostAndPort.indexOf(":");
  const host = colonIndex !== -1 ? hostAndPort.slice(0, colonIndex) : hostAndPort;

  // Enforce strictly literal loopback address 127.0.0.1 (reject localhost and all other hosts)
  if (host !== "127.0.0.1") {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Test connections are strictly restricted to literal loopback '127.0.0.1'. Host '${host}' is forbidden.`,
    );
  }

  // Parse path and query parameters
  const remainder = withoutProtocol.slice(authorityEnd);
  const pathPart = remainder.startsWith("/")
    ? remainder.slice(1).split("?")[0]
    : "";
  const queryPart = remainder.includes("?")
    ? remainder.slice(remainder.indexOf("?") + 1)
    : "";

  // Verify database name
  if (pathPart !== "food_delivery_test") {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Test database name must strictly be 'food_delivery_test'. Received: '${pathPart}'.`,
    );
  }

  // Strict query parameter validation: must have directConnection=true and nothing else
  const hasDirectConnection = parseAndValidateTestQueryParams(queryPart);
  if (!hasDirectConnection) {
    throw new Error(
      `DATABASE SAFETY VIOLATION: URI query parameters must strictly include 'directConnection=true'.`,
    );
  }
};

/**
 * Normalizes and validates a candidate test MongoDB URI:
 * 1. Validates protocol, host, and database name.
 * 2. Parses query parameters with strict whitelist and case-folding.
 * 3. Enforces directConnection=true and rejects any other query parameter.
 * 4. Reconstructs and returns the canonical normalized URI.
 */
export const normalizeAndValidateTestUri = (rawUri: string): string => {
  if (!rawUri.startsWith("mongodb://")) {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Test connection URI must use 'mongodb://' protocol. Received: '${rawUri}'. Protocol 'mongodb+srv://' is strictly prohibited.`,
    );
  }

  const withoutProtocol = rawUri.slice("mongodb://".length);

  const slashIndex = withoutProtocol.indexOf("/");
  const questionIndex = withoutProtocol.indexOf("?");
  let authorityEnd = withoutProtocol.length;

  if (slashIndex !== -1 && questionIndex !== -1) {
    authorityEnd = Math.min(slashIndex, questionIndex);
  } else if (slashIndex !== -1) {
    authorityEnd = slashIndex;
  } else if (questionIndex !== -1) {
    authorityEnd = questionIndex;
  }

  const authority = withoutProtocol.slice(0, authorityEnd);

  if (authority.includes(",")) {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Multiple seed hosts are strictly prohibited. Received: '${authority}'.`,
    );
  }

  const atIndex = authority.lastIndexOf("@");
  const credentialsPart = atIndex !== -1 ? authority.slice(0, atIndex + 1) : "";
  const hostAndPort = atIndex !== -1 ? authority.slice(atIndex + 1) : authority;

  const colonIndex = hostAndPort.indexOf(":");
  const host = colonIndex !== -1 ? hostAndPort.slice(0, colonIndex) : hostAndPort;
  const port = colonIndex !== -1 ? hostAndPort.slice(colonIndex + 1) : "";

  if (host !== "127.0.0.1") {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Test connections are strictly restricted to literal loopback '127.0.0.1'. Host '${host}' is forbidden.`,
    );
  }

  const remainder = withoutProtocol.slice(authorityEnd);
  let pathPart = "";
  let queryPart = "";

  if (remainder.includes("?")) {
    const qIdx = remainder.indexOf("?");
    pathPart = remainder.slice(0, qIdx);
    queryPart = remainder.slice(qIdx + 1);
  } else {
    pathPart = remainder;
  }

  if (pathPart.startsWith("/")) {
    pathPart = pathPart.slice(1);
  }

  if (pathPart !== "food_delivery_test") {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Test database name must strictly be 'food_delivery_test'. Received: '${pathPart}'.`,
    );
  }

  // Validate query parameters with strict whitelist and case folding
  parseAndValidateTestQueryParams(queryPart);

  const portPart = port ? `:${port}` : "";

  return (
    `mongodb://${credentialsPart}127.0.0.1${portPart}/food_delivery_test?directConnection=true`
  );
};

/**
 * Verifies that the connected Mongoose client topology strictly consists of
 * exactly one server at loopback 127.0.0.1 and target database food_delivery_test.
 */
export const verifyConnectedTopology = async (): Promise<void> => {
  const client = mongoose.connection.getClient() as any;
  const topology = client.topology;
  const servers = topology?.description?.servers;

  if (!servers || servers.size !== 1) {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Connected topology must contain exactly 1 server. Detected servers count: ${servers ? servers.size : 0}.`,
    );
  }

  const [serverAddress] = servers.keys();
  if (!serverAddress || !serverAddress.startsWith("127.0.0.1:")) {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Connected topology server must be loopback '127.0.0.1:<port>'. Detected: '${serverAddress}'.`,
    );
  }

  if (mongoose.connection.host !== "127.0.0.1") {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Mongoose connection host must be '127.0.0.1'. Detected: '${mongoose.connection.host}'.`,
    );
  }

  if (mongoose.connection.name !== "food_delivery_test") {
    throw new Error(
      `DATABASE SAFETY VIOLATION: Mongoose connection database name must be 'food_delivery_test'. Detected: '${mongoose.connection.name}'.`,
    );
  }
};

beforeAll(async () => {
  let targetUri: string;

  try {
    if (process.env.TEST_MONGO_URI) {
      targetUri = process.env.TEST_MONGO_URI;
    } else {
      mongoMemoryServer = await MongoMemoryServer.create({
        instance: {
          dbName: "food_delivery_test",
          ip: "127.0.0.1",
        },
        binary: {
          downloadDir: binaryCacheDir,
        },
      });
      targetUri = mongoMemoryServer.getUri();
      if (!targetUri.includes("/food_delivery_test")) {
        const base = targetUri.endsWith("/") ? targetUri.slice(0, -1) : targetUri;
        targetUri = `${base}/food_delivery_test`;
      }
    }

    const normalizedUri = normalizeAndValidateTestUri(targetUri);
    validateTestUri(normalizedUri);

    await mongoose.connect(normalizedUri);
    await verifyConnectedTopology();
  } catch (error) {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
    if (mongoMemoryServer) {
      await mongoMemoryServer.stop().catch(() => {});
      mongoMemoryServer = null;
    }
    throw error;
  }
});

beforeEach(async () => {
  if (
    mongoose.connection.host !== "127.0.0.1" ||
    mongoose.connection.name !== "food_delivery_test"
  ) {
    throw new Error(
      "DATABASE SAFETY VIOLATION: Attempted collection reset on non-test database connection.",
    );
  }

  const collections = Object.values(mongoose.connection.collections);
  for (const collection of collections) {
    await collection.deleteMany({});
  }
});

afterAll(async () => {
  try {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
  } finally {
    if (mongoMemoryServer) {
      await mongoMemoryServer.stop();
      mongoMemoryServer = null;
    }
  }
});
