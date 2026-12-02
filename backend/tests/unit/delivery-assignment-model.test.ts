import { describe, it, expect } from "vitest";
import mongoose from "mongoose";
import {
  DeliveryAssignment,
  isCombinedAssignment,
  getAssignmentShopIds,
  getAssignmentShopOrderIds,
  areAllPickupsCompleted,
} from "../../src/models/deliveryAssignment.model.js";

describe("Unit Tests: DeliveryAssignment Model & Validation", () => {
  const dummyOrderId = new mongoose.Types.ObjectId();
  const dummyShopId1 = new mongoose.Types.ObjectId();
  const dummyShopId2 = new mongoose.Types.ObjectId();
  const dummyShopOrderId1 = new mongoose.Types.ObjectId();
  const dummyShopOrderId2 = new mongoose.Types.ObjectId();

  describe("Combined Assignment Validation", () => {
    it("successfully creates and validates a combined assignment with multiple pickup stops", async () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        assignmentType: "combined",
        status: "available",
        pickups: [
          {
            shop: dummyShopId1,
            shopOrderId: dummyShopOrderId1,
            status: "pending",
            pickupCode: "P-STOP-1",
            shopName: "Pizza Palace",
            shopAddress: "123 Main St",
            shopLocation: { type: "Point", coordinates: [88.35, 22.55] },
            items: [
              {
                item: new mongoose.Types.ObjectId(),
                name: "Margherita",
                price: 250,
                quantity: 1,
                subtotal: 250,
              },
            ],
            itemTotal: 250,
          },
          {
            shop: dummyShopId2,
            shopOrderId: dummyShopOrderId2,
            status: "pending",
            pickupCode: "P-STOP-2",
            shopName: "Burger Bistro",
            shopAddress: "456 Side St",
            shopLocation: { type: "Point", coordinates: [88.36, 22.56] },
            items: [
              {
                item: new mongoose.Types.ObjectId(),
                name: "Cheese Burger",
                price: 150,
                quantity: 2,
                subtotal: 300,
              },
            ],
            itemTotal: 300,
          },
        ],
        deliveryAddress: {
          text: "789 Customer Ave",
          latitude: 22.57,
          longitude: 88.37,
        },
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeUndefined();
      expect(assignment.assignmentType).toBe("combined");
      expect(assignment.pickups).toHaveLength(2);
      expect(assignment.pickups[0]?.status).toBe("pending");
      expect(assignment.pickups[1]?.status).toBe("pending");
      expect(assignment.status).toBe("available");
    });

    it("automatically defaults assignmentType to 'combined' when non-empty pickups array is provided", () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        pickups: [
          {
            shop: dummyShopId1,
            shopOrderId: dummyShopOrderId1,
          },
        ],
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeUndefined();
      expect(assignment.assignmentType).toBe("combined");
    });

    it("fails validation if a combined assignment has an empty pickups array", () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        assignmentType: "combined",
        pickups: [],
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeDefined();
      expect(validationError?.errors["pickups"]?.message).toContain(
        "Combined delivery assignment must contain at least one pickup stop",
      );
    });

    it("fails validation if pickups contain duplicate shopOrderId values", () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        assignmentType: "combined",
        pickups: [
          {
            shop: dummyShopId1,
            shopOrderId: dummyShopOrderId1,
          },
          {
            shop: dummyShopId2,
            shopOrderId: dummyShopOrderId1, // Duplicate shopOrderId
          },
        ],
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeDefined();
      expect(validationError?.errors["pickups"]?.message).toContain(
        "Each pickup stop in an assignment must have a unique shopOrderId",
      );
    });

    it("fails validation if a pickup stop is missing shop or shopOrderId", () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        assignmentType: "combined",
        pickups: [
          {
            // Missing shop and shopOrderId
            status: "pending",
          } as any,
        ],
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeDefined();
      expect(validationError?.errors["pickups.0.shop"]).toBeDefined();
      expect(validationError?.errors["pickups.0.shopOrderId"]).toBeDefined();
    });

    it("fails validation if an invalid status is supplied to an assignment or pickup stop", () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        assignmentType: "combined",
        status: "invalid_status" as any,
        pickups: [
          {
            shop: dummyShopId1,
            shopOrderId: dummyShopOrderId1,
            status: "invalid_stop_status" as any,
          },
        ],
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeDefined();
      expect(validationError?.errors["status"]).toBeDefined();
      expect(validationError?.errors["pickups.0.status"]).toBeDefined();
    });

    it("allows valid multi-stage statuses: collecting, pickedUp, delivered", () => {
      const validStatuses = [
        "available",
        "accepted",
        "collecting",
        "pickedUp",
        "delivered",
        "cancelled",
      ] as const;

      for (const status of validStatuses) {
        const assignment = new DeliveryAssignment({
          orderId: dummyOrderId,
          assignmentType: "combined",
          status,
          pickups: [
            {
              shop: dummyShopId1,
              shopOrderId: dummyShopOrderId1,
            },
          ],
        });
        const err = assignment.validateSync();
        expect(err).toBeUndefined();
      }
    });
  });

  describe("Legacy Assignment Backward Compatibility", () => {
    it("successfully creates and validates a legacy single-restaurant assignment", () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        shopId: dummyShopId1,
        shopOrderId: dummyShopOrderId1,
        assignedTo: null,
        status: "available",
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeUndefined();
      expect(assignment.assignmentType).toBe("legacy");
      expect(assignment.shopId?.toString()).toBe(dummyShopId1.toString());
      expect(assignment.shopOrderId?.toString()).toBe(
        dummyShopOrderId1.toString(),
      );
      expect(assignment.pickups).toHaveLength(0);
    });

    it("fails validation for legacy assignments if shopId or shopOrderId is missing", () => {
      const assignment = new DeliveryAssignment({
        orderId: dummyOrderId,
        assignmentType: "legacy",
        // missing shopId and shopOrderId
      });

      const validationError = assignment.validateSync();
      expect(validationError).toBeDefined();
      expect(validationError?.errors["shopId"]).toBeDefined();
      expect(validationError?.errors["shopOrderId"]).toBeDefined();
    });
  });

  describe("Model Helper Functions", () => {
    it("correctly identifies combined vs legacy assignments using isCombinedAssignment", () => {
      const combined = {
        assignmentType: "combined" as const,
        pickups: [
          {
            shop: dummyShopId1,
            shopOrderId: dummyShopOrderId1,
            status: "pending" as const,
          },
        ],
      };

      const legacy = {
        assignmentType: "legacy" as const,
        shopId: dummyShopId1,
        shopOrderId: dummyShopOrderId1,
        pickups: [],
      };

      expect(isCombinedAssignment(combined as any)).toBe(true);
      expect(isCombinedAssignment(legacy as any)).toBe(false);
      expect(isCombinedAssignment(null)).toBe(false);
    });

    it("retrieves all participating shop IDs using getAssignmentShopIds", () => {
      const combined = {
        assignmentType: "combined" as const,
        pickups: [
          { shop: dummyShopId1, shopOrderId: dummyShopOrderId1, status: "pending" as const },
          { shop: dummyShopId2, shopOrderId: dummyShopOrderId2, status: "pending" as const },
        ],
      };

      const legacy = {
        assignmentType: "legacy" as const,
        shopId: dummyShopId1,
        shopOrderId: dummyShopOrderId1,
      };

      expect(getAssignmentShopIds(combined as any)).toEqual([
        dummyShopId1,
        dummyShopId2,
      ]);
      expect(getAssignmentShopIds(legacy as any)).toEqual([dummyShopId1]);
      expect(getAssignmentShopIds(null)).toEqual([]);
    });

    it("retrieves all participating shopOrder IDs using getAssignmentShopOrderIds", () => {
      const combined = {
        assignmentType: "combined" as const,
        pickups: [
          { shop: dummyShopId1, shopOrderId: dummyShopOrderId1, status: "pending" as const },
          { shop: dummyShopId2, shopOrderId: dummyShopOrderId2, status: "pending" as const },
        ],
      };

      const legacy = {
        assignmentType: "legacy" as const,
        shopId: dummyShopId1,
        shopOrderId: dummyShopOrderId1,
      };

      expect(getAssignmentShopOrderIds(combined as any)).toEqual([
        dummyShopOrderId1,
        dummyShopOrderId2,
      ]);
      expect(getAssignmentShopOrderIds(legacy as any)).toEqual([
        dummyShopOrderId1,
      ]);
      expect(getAssignmentShopOrderIds(null)).toEqual([]);
    });

    it("correctly evaluates areAllPickupsCompleted for combined and legacy assignments", () => {
      const incompleteCombined = {
        assignmentType: "combined" as const,
        pickups: [
          { shop: dummyShopId1, shopOrderId: dummyShopOrderId1, status: "pickedUp" as const },
          { shop: dummyShopId2, shopOrderId: dummyShopOrderId2, status: "pending" as const },
        ],
      };

      const completeCombined = {
        assignmentType: "combined" as const,
        pickups: [
          { shop: dummyShopId1, shopOrderId: dummyShopOrderId1, status: "pickedUp" as const },
          { shop: dummyShopId2, shopOrderId: dummyShopOrderId2, status: "pickedUp" as const },
        ],
      };

      const cancelledAndPickedUpCombined = {
        assignmentType: "combined" as const,
        pickups: [
          { shop: dummyShopId1, shopOrderId: dummyShopOrderId1, status: "pickedUp" as const },
          { shop: dummyShopId2, shopOrderId: dummyShopOrderId2, status: "cancelled" as const },
        ],
      };

      const legacyNotPickedUp = {
        assignmentType: "legacy" as const,
        status: "accepted" as const,
      };

      const legacyPickedUp = {
        assignmentType: "legacy" as const,
        status: "pickedUp" as const,
      };

      expect(areAllPickupsCompleted(incompleteCombined as any)).toBe(false);
      expect(areAllPickupsCompleted(completeCombined as any)).toBe(true);
      expect(areAllPickupsCompleted(cancelledAndPickedUpCombined as any)).toBe(true);
      expect(areAllPickupsCompleted(legacyNotPickedUp as any)).toBe(false);
      expect(areAllPickupsCompleted(legacyPickedUp as any)).toBe(true);
      expect(areAllPickupsCompleted(null)).toBe(false);
    });
  });
});
