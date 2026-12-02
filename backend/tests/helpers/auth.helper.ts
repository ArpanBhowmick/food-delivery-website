import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { User, type IUser } from "../../src/models/user.model.js";

/**
 * Creates a signed JWT bearer token using the test environment's ACCESS_SECRET.
 */
export const createTestToken = (
  userId: string | mongoose.Types.ObjectId,
): string => {
  const secret =
    process.env.ACCESS_SECRET || "test-jwt-secret-phase1-validation-only";
  return jwt.sign({ id: userId.toString() }, secret, { expiresIn: "1h" });
};

/**
 * Creates and persists a genuine test User in the isolated test database,
 * returning the user document, signed JWT token, and Authorization header.
 */
export const createTestUser = async (
  role: "user" | "owner" | "deliveryBoy",
  overrides: Partial<IUser> = {},
) => {
  const uniqueSuffix = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}`;
  const user = (await User.create({
    name: `Test ${role} ${uniqueSuffix}`,
    email: `test-${role}-${uniqueSuffix}@example.com`,
    password: "password123",
    mobile: `9${Math.floor(100000000 + Math.random() * 900000000)}`,
    role,
    provider: "local",
    ...overrides,
  })) as any;

  const token = createTestToken(user._id);
  const authHeader = `Bearer ${token}`;

  return { user, token, authHeader };
};
