import { describe, it, expect } from "vitest";
import {
  calculateParentOrderStatus,
  isTerminalOrderStatus,
} from "../../src/util/orderStatus.util.js";

describe("Unit Tests: Parent Order Status Aggregation", () => {
  describe("isTerminalOrderStatus", () => {
    it("identifies delivered and cancelled as terminal statuses", () => {
      expect(isTerminalOrderStatus("delivered")).toBe(true);
      expect(isTerminalOrderStatus("cancelled")).toBe(true);
    });

    it("identifies placed, preparing, and outForDelivery as non-terminal statuses", () => {
      expect(isTerminalOrderStatus("placed")).toBe(false);
      expect(isTerminalOrderStatus("preparing")).toBe(false);
      expect(isTerminalOrderStatus("outForDelivery")).toBe(false);
    });
  });

  describe("calculateParentOrderStatus - Single Restaurant Orders", () => {
    it("returns placed when single shop order is placed", () => {
      expect(calculateParentOrderStatus([{ orderStatus: "placed" }])).toBe("placed");
    });

    it("returns preparing when single shop order is preparing", () => {
      expect(calculateParentOrderStatus([{ orderStatus: "preparing" }])).toBe("preparing");
    });

    it("returns outForDelivery when single shop order is outForDelivery", () => {
      expect(calculateParentOrderStatus([{ orderStatus: "outForDelivery" }])).toBe(
        "outForDelivery",
      );
    });

    it("returns delivered when single shop order is delivered", () => {
      expect(calculateParentOrderStatus([{ orderStatus: "delivered" }])).toBe("delivered");
    });

    it("returns cancelled when single shop order is cancelled", () => {
      expect(calculateParentOrderStatus([{ orderStatus: "cancelled" }])).toBe("cancelled");
    });
  });

  describe("calculateParentOrderStatus - Multiple Restaurant Orders (Normal Flow)", () => {
    it("returns placed when all shop orders are placed", () => {
      expect(
        calculateParentOrderStatus([
          { orderStatus: "placed" },
          { orderStatus: "placed" },
          { orderStatus: "placed" },
        ]),
      ).toBe("placed");
    });

    it("returns preparing when at least one shop order is preparing and others are placed", () => {
      // Direct regression test: previously fell back to placed
      expect(
        calculateParentOrderStatus([
          { orderStatus: "preparing" },
          { orderStatus: "placed" },
        ]),
      ).toBe("preparing");

      expect(
        calculateParentOrderStatus([
          { orderStatus: "placed" },
          { orderStatus: "preparing" },
          { orderStatus: "placed" },
        ]),
      ).toBe("preparing");
    });

    it("returns preparing when all shop orders are preparing", () => {
      expect(
        calculateParentOrderStatus([
          { orderStatus: "preparing" },
          { orderStatus: "preparing" },
        ]),
      ).toBe("preparing");
    });

    it("returns preparing when one shop order is outForDelivery but others are placed or preparing", () => {
      // Direct regression test: previously fell back to placed
      expect(
        calculateParentOrderStatus([
          { orderStatus: "outForDelivery" },
          { orderStatus: "placed" },
        ]),
      ).toBe("preparing");

      expect(
        calculateParentOrderStatus([
          { orderStatus: "outForDelivery" },
          { orderStatus: "preparing" },
        ]),
      ).toBe("preparing");

      expect(
        calculateParentOrderStatus([
          { orderStatus: "outForDelivery" },
          { orderStatus: "preparing" },
          { orderStatus: "placed" },
          { orderStatus: "outForDelivery" },
        ]),
      ).toBe("preparing");
    });

    it("returns outForDelivery when ALL active shop orders are outForDelivery", () => {
      expect(
        calculateParentOrderStatus([
          { orderStatus: "outForDelivery" },
          { orderStatus: "outForDelivery" },
        ]),
      ).toBe("outForDelivery");

      expect(
        calculateParentOrderStatus([
          { orderStatus: "outForDelivery" },
          { orderStatus: "outForDelivery" },
          { orderStatus: "outForDelivery" },
          { orderStatus: "outForDelivery" },
        ]),
      ).toBe("outForDelivery");
    });

    it("returns outForDelivery when some are delivered and others are outForDelivery", () => {
      // Direct regression test: previously fell back to placed
      expect(
        calculateParentOrderStatus([
          { orderStatus: "delivered" },
          { orderStatus: "outForDelivery" },
        ]),
      ).toBe("outForDelivery");

      expect(
        calculateParentOrderStatus([
          { orderStatus: "delivered" },
          { orderStatus: "outForDelivery" },
          { orderStatus: "delivered" },
        ]),
      ).toBe("outForDelivery");
    });

    it("returns delivered when ALL active shop orders are delivered", () => {
      expect(
        calculateParentOrderStatus([
          { orderStatus: "delivered" },
          { orderStatus: "delivered" },
        ]),
      ).toBe("delivered");

      expect(
        calculateParentOrderStatus([
          { orderStatus: "delivered" },
          { orderStatus: "delivered" },
          { orderStatus: "delivered" },
          { orderStatus: "delivered" },
        ]),
      ).toBe("delivered");
    });
  });

  describe("calculateParentOrderStatus - Cancellation Handling", () => {
    it("returns cancelled when all shop orders are cancelled", () => {
      expect(
        calculateParentOrderStatus([
          { orderStatus: "cancelled" },
          { orderStatus: "cancelled" },
        ]),
      ).toBe("cancelled");
    });

    it("excludes cancelled portions and evaluates remaining active portions correctly", () => {
      // Cancelled + Placed -> Placed
      expect(
        calculateParentOrderStatus([
          { orderStatus: "cancelled" },
          { orderStatus: "placed" },
        ]),
      ).toBe("placed");

      // Cancelled + Preparing -> Preparing
      expect(
        calculateParentOrderStatus([
          { orderStatus: "cancelled" },
          { orderStatus: "preparing" },
        ]),
      ).toBe("preparing");

      // Cancelled + OutForDelivery -> OutForDelivery
      expect(
        calculateParentOrderStatus([
          { orderStatus: "cancelled" },
          { orderStatus: "outForDelivery" },
        ]),
      ).toBe("outForDelivery");

      // Cancelled + Delivered -> Delivered
      expect(
        calculateParentOrderStatus([
          { orderStatus: "cancelled" },
          { orderStatus: "delivered" },
        ]),
      ).toBe("delivered");

      // Mixed: Cancelled + OutForDelivery + Preparing -> Preparing
      expect(
        calculateParentOrderStatus([
          { orderStatus: "cancelled" },
          { orderStatus: "outForDelivery" },
          { orderStatus: "preparing" },
        ]),
      ).toBe("preparing");

      // Mixed: Cancelled + OutForDelivery + OutForDelivery -> OutForDelivery
      expect(
        calculateParentOrderStatus([
          { orderStatus: "cancelled" },
          { orderStatus: "outForDelivery" },
          { orderStatus: "outForDelivery" },
        ]),
      ).toBe("outForDelivery");
    });
  });

  describe("calculateParentOrderStatus - Defensive & Edge Cases", () => {
    it("throws an error when shopOrders array is empty", () => {
      expect(() => calculateParentOrderStatus([])).toThrow(
        "Invalid input: shopOrders array cannot be empty",
      );
    });

    it("throws an error when input is not an array", () => {
      expect(() => calculateParentOrderStatus(null as any)).toThrow(
        "Invalid input: shopOrders array cannot be empty",
      );
    });

    it("throws an error when an unsupported or invalid status string is encountered", () => {
      expect(() =>
        calculateParentOrderStatus([
          { orderStatus: "invalid_status" as any },
          { orderStatus: "placed" },
        ]),
      ).toThrow("Invalid or unsupported shop order status: 'invalid_status'");

      expect(() =>
        calculateParentOrderStatus([
          { orderStatus: "" as any },
        ]),
      ).toThrow("Invalid or unsupported shop order status: ''");

      expect(() =>
        calculateParentOrderStatus([
          { orderStatus: "ready" as any }, // 'ready' is not in our enum
        ]),
      ).toThrow("Invalid or unsupported shop order status: 'ready'");
    });
  });
});
