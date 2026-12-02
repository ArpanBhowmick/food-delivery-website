import express from "express";
import cookieParser from "cookie-parser";
import { type Server } from "socket.io";
import { setIO } from "../../src/socket/io.js";
import orderRouter from "../../src/routes/order.route.js";
import deliveryRouter from "../../src/routes/delivery.route.js";
import userRouter from "../../src/routes/user.route.js";
import shopRouter from "../../src/routes/shop.route.js";
import itemRouter from "../../src/routes/item.route.js";
import authRouter from "../../src/routes/auth.route.js";

/**
 * Initializes and returns an isolated Express application instance
 * configured with production routes and middleware for Supertest HTTP assertions.
 * Never calls server.listen() and never connects to production infrastructure.
 */
export const createTestApp = (): express.Application => {
  const app = express();

  // Initialize mock Socket.IO to support controller emit operations without socket listeners
  const mockIO = {
    to: () => ({
      emit: () => true,
    }),
    emit: () => true,
  } as unknown as Server;

  setIO(mockIO);

  app.use(express.json());
  app.use(cookieParser());

  // Mount application routes
  app.use("/api/order", orderRouter);
  app.use("/api/delivery", deliveryRouter);
  app.use("/api/user", userRouter);
  app.use("/api/shop", shopRouter);
  app.use("/api/item", itemRouter);
  app.use("/api/auth", authRouter);

  return app;
};
