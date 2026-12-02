import { describe, it, expect, vi, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";

// Mock email utility so OTP emails do not attempt real SMTP connections in tests
vi.mock("../../src/util/sendEmail.js", () => ({
  default: vi.fn().mockResolvedValue({ messageId: "test-email-id" }),
  sendEmail: vi.fn().mockResolvedValue({ messageId: "test-email-id" }),
}));

import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";
import { Order } from "../../src/models/order.model.js";
import { User } from "../../src/models/user.model.js";
import { Item } from "../../src/models/item.modal.js";
import { DeliveryAssignment } from "../../src/models/deliveryAssignment.model.js";

describe("Integration Tests: Multi-Pickup Rider Workflow & Lifecycle (Phase 5)", () => {
  const app = createTestApp();

  beforeEach(async () => {
    await DeliveryAssignment.deleteMany({});
    await Order.deleteMany({});
    await Shop.deleteMany({});
    await Item.deleteMany({});
    await User.deleteMany({});
  });

  // Helper to create a test shop fixture
  const createShopFixture = async (
    ownerId: mongoose.Types.ObjectId,
    name: string,
    coords: [number, number] | null = [88.35, 22.55],
  ) => {
    const shopDoc: any = {
      name,
      owner: ownerId,
      city: "Kolkata",
      state: "West Bengal",
      address: `${name} Street`,
      isActive: true,
    };
    if (coords) {
      shopDoc.location = { type: "Point", coordinates: coords };
    }
    return (await Shop.create(shopDoc)) as any;
  };

  // Helper to create a multi-shop order fixture
  const createOrderFixture = async (
    customer: any,
    shopsData: Array<{
      shop: any;
      owner: any;
      status?: "placed" | "preparing" | "outForDelivery" | "delivered" | "cancelled";
      price?: number;
    }>,
    deliveryCoords: [number, number] = [88.36, 22.56],
  ) => {
    const shopOrders = shopsData.map(({ shop, owner, status, price }) => {
      const itemPrice = price || 150;
      return {
        _id: new mongoose.Types.ObjectId(),
        shop: shop._id,
        owner: owner.user._id,
        items: [
          {
            item: new mongoose.Types.ObjectId(),
            name: `${shop.name} Dish`,
            image: "https://example.com/dish.jpg",
            price: itemPrice,
            quantity: 1,
            subtotal: itemPrice,
          },
        ],
        itemTotal: itemPrice,
        orderStatus: (status || "outForDelivery") as
          | "placed"
          | "preparing"
          | "outForDelivery"
          | "delivered"
          | "cancelled",
      };
    });

    const totalAmount = shopOrders.reduce((sum, so) => sum + so.itemTotal, 0);

    const order = (await Order.create({
      user: customer.user._id,
      shopOrders,
      deliveryAddress: {
        text: "77 Park Street, Kolkata",
        latitude: deliveryCoords[1],
        longitude: deliveryCoords[0],
      },
      pricing: {
        itemTotal: totalAmount,
        deliveryFee: 40,
        discount: 0,
        totalAmount: totalAmount + 40,
      },
      orderStatus: "outForDelivery",
    })) as any;

    return order;
  };

  // Helper to create a combined assignment fixture
  const createCombinedAssignmentFixture = async (params: {
    order: any;
    shopsData: Array<{
      shop: any;
      shopOrderId: mongoose.Types.ObjectId;
      pickupStatus?: "pending" | "pickedUp" | "cancelled";
      pickupCode?: string;
      pickedUpAt?: Date;
    }>;
    status?: "available" | "accepted" | "collecting" | "pickedUp" | "delivered" | "cancelled";
    assignedTo?: any;
    acceptedAt?: Date;
    broadcastedRiders?: any[];
  }) => {
    const pickups = params.shopsData.map((data, index) => ({
      shop: data.shop._id,
      shopOrderId: data.shopOrderId,
      shopName: data.shop.name,
      shopAddress: data.shop.address,
      shopLocation: data.shop.location,
      items: [
        {
          item: new mongoose.Types.ObjectId(),
          name: `${data.shop.name} Dish`,
          image: "https://example.com/dish.jpg",
          price: 150,
          quantity: 1,
          subtotal: 150,
        },
      ],
      itemTotal: 150,
      status: data.pickupStatus || "pending",
      sequence: index + 1,
      pickupCode: data.pickupCode,
      pickupCodeGeneratedAt: data.pickupCode ? new Date() : undefined,
      pickedUpAt: data.pickedUpAt,
    }));

    const broadcastedTo = (params.broadcastedRiders || []).map((r) => ({
      deliveryBoy: r.user?._id || r._id || r,
      status: "notified" as const,
      notifiedAt: new Date(),
    }));

    return (await DeliveryAssignment.create({
      orderId: params.order._id,
      assignmentType: "combined",
      status: params.status || "available",
      assignedTo: params.assignedTo ? (params.assignedTo.user?._id || params.assignedTo) : null,
      acceptedAt: params.acceptedAt,
      deliveryAddress: params.order.deliveryAddress,
      pickups,
      broadcastedTo,
    })) as any;
  };

  // Helper to create a legacy assignment fixture
  const createLegacyAssignmentFixture = async (params: {
    order: any;
    shop: any;
    shopOrderId: mongoose.Types.ObjectId;
    status?: "available" | "accepted" | "pickedUp" | "delivered";
    assignedTo?: any;
    acceptedAt?: Date;
    broadcastedRiders?: any[];
    pickupCode?: string;
  }) => {
    const broadcastedTo = (params.broadcastedRiders || []).map((r) => ({
      deliveryBoy: r.user?._id || r._id || r,
      status: "notified" as const,
      notifiedAt: new Date(),
    }));

    return (await DeliveryAssignment.create({
      orderId: params.order._id,
      shopId: params.shop._id,
      shopOrderId: params.shopOrderId,
      assignmentType: "legacy",
      status: params.status || "available",
      assignedTo: params.assignedTo ? (params.assignedTo.user?._id || params.assignedTo) : null,
      acceptedAt: params.acceptedAt,
      pickupCode: params.pickupCode,
      broadcastedTo,
    })) as any;
  };

  // =========================================================================
  // SCENARIO 1: Combined assignment listing in availableAssignments
  // =========================================================================
  describe("Scenario 1: Combined assignment listing in availableAssignments", () => {
    it("returns combined multi-stop assignments for notified riders and omits for unnotified riders", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const riderNotified = await createTestUser("deliveryBoy");
      const riderUnnotified = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Bistro 1", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Bistro 2", [88.36, 22.56]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [riderNotified],
      });

      // Notified rider fetches available assignments
      const resNotified = await request(app)
        .get("/api/delivery/availableAssignments")
        .set("Authorization", riderNotified.authHeader);

      expect(resNotified.status).toBe(200);
      expect(resNotified.body.success).toBe(true);
      expect(resNotified.body.assignments).toHaveLength(1);

      const assignedItem = resNotified.body.assignments[0];
      expect(assignedItem.assignmentType).toBe("combined");
      expect(assignedItem.totalPickups).toBe(2);
      expect(assignedItem.pickups).toHaveLength(2);
      expect(assignedItem.pickups[0].shopName).toBe("Bistro 1");
      expect(assignedItem.pickups[1].shopName).toBe("Bistro 2");
      expect(assignedItem.deliveryAddress.text).toBe("77 Park Street, Kolkata");

      // Unnotified rider fetches available assignments
      const resUnnotified = await request(app)
        .get("/api/delivery/availableAssignments")
        .set("Authorization", riderUnnotified.authHeader);

      expect(resUnnotified.status).toBe(200);
      expect(resUnnotified.body.success).toBe(true);
      expect(resUnnotified.body.assignments).toHaveLength(0);
    });
  });

  // =========================================================================
  // SCENARIO 2: Atomic rider acceptance
  // =========================================================================
  describe("Scenario 2: Atomic rider acceptance", () => {
    it("atomically accepts a combined assignment and populates acceptance metadata", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Shop Alpha", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Shop Beta", [88.36, 22.56]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      const acceptRes = await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.success).toBe(true);
      expect(acceptRes.body.assignment.status).toBe("accepted");
      expect(acceptRes.body.assignment.assignedTo).toBe(rider.user._id.toString());

      // Verify database state
      const dbDoc = await DeliveryAssignment.findById(assignment._id);
      expect(dbDoc).toBeDefined();
      expect(dbDoc!.status).toBe("accepted");
      expect(dbDoc!.assignedTo?.toString()).toBe(rider.user._id.toString());
      expect(dbDoc!.acceptedAt).toBeDefined();

      // Check activeAssignments endpoint for rider
      const activeRes = await request(app)
        .get("/api/delivery/activeAssignments")
        .set("Authorization", rider.authHeader);

      expect(activeRes.status).toBe(200);
      expect(activeRes.body.success).toBe(true);
      expect(activeRes.body.assignments).toHaveLength(1);
      expect(activeRes.body.assignments[0].assignmentType).toBe("combined");
      expect(activeRes.body.assignments[0].pickups).toHaveLength(2);
    });
  });

  // =========================================================================
  // SCENARIO 3: Unique pickup code generation across all stops in pickups[]
  // =========================================================================
  describe("Scenario 3: Unique pickup code generation across all stops in pickups[]", () => {
    it("generates a distinct Base62 pickupCode for each restaurant stop on acceptance", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const owner3 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Unique Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Unique Shop 2");
      const shop3 = await createShopFixture(owner3.user._id, "Unique Shop 3");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
        { shop: shop3, owner: owner3 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
          { shop: shop3, shopOrderId: order.shopOrders[2]._id },
        ],
        broadcastedRiders: [rider],
      });

      const acceptRes = await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      expect(acceptRes.status).toBe(200);

      const dbDoc = await DeliveryAssignment.findById(assignment._id);
      expect(dbDoc!.pickups).toHaveLength(3);

      const codes = dbDoc!.pickups.map((p) => p.pickupCode);
      // Ensure all pickup codes are defined, non-empty, and strings of 6-8 chars
      for (const code of codes) {
        expect(code).toBeDefined();
        expect(typeof code).toBe("string");
        expect(code!.length).toBeGreaterThanOrEqual(6);
      }

      // Ensure all generated pickup codes are strictly unique
      const uniqueCodes = new Set(codes);
      expect(uniqueCodes.size).toBe(3);

      // Ensure top-level legacy pickupCode is NOT set
      expect(dbDoc!.pickupCode).toBeUndefined();
    });
  });

  // =========================================================================
  // SCENARIO 4: Concurrent rider acceptance race (Promise.all)
  // =========================================================================
  describe("Scenario 4: Concurrent rider acceptance race (Promise.all)", () => {
    it("atomically claims the assignment for exactly one rider and returns 409 to the other", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const rider1 = await createTestUser("deliveryBoy");
      const rider2 = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Race Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Race Shop 2");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider1, rider2],
      });

      // Fire concurrent acceptance requests
      const [res1, res2] = await Promise.all([
        request(app)
          .patch(`/api/delivery/${assignment._id}/accept`)
          .set("Authorization", rider1.authHeader),
        request(app)
          .patch(`/api/delivery/${assignment._id}/accept`)
          .set("Authorization", rider2.authHeader),
      ]);

      const statuses = [res1.status, res2.status];
      expect(statuses).toContain(200);
      expect(statuses).toContain(409);

      const winnerRes = res1.status === 200 ? res1 : res2;
      const loserRes = res1.status === 409 ? res1 : res2;

      expect(winnerRes.body.success).toBe(true);
      expect(loserRes.body.success).toBe(false);
      expect(loserRes.body.message).toBe("Delivery assignment is no longer available");

      // Verify that the database stores only the winning rider
      const dbDoc = await DeliveryAssignment.findById(assignment._id);
      expect(dbDoc!.status).toBe("accepted");
      const winnerId = winnerRes === res1 ? rider1.user._id : rider2.user._id;
      expect(dbDoc!.assignedTo?.toString()).toBe(winnerId.toString());
    });
  });

  // =========================================================================
  // SCENARIO 5: Five independent restaurant pickup verifications
  // =========================================================================
  describe("Scenario 5: Five independent restaurant pickup verifications", () => {
    it("allows 5 distinct restaurant owners to independently verify their respective pickup codes", async () => {
      const customer = await createTestUser("user");
      const rider = await createTestUser("deliveryBoy");

      const owners = await Promise.all([
        createTestUser("owner"),
        createTestUser("owner"),
        createTestUser("owner"),
        createTestUser("owner"),
        createTestUser("owner"),
      ]);

      const shops = await Promise.all(
        owners.map((owner, idx) =>
          createShopFixture(owner.user._id, `MultiRestaurant Stop ${idx + 1}`),
        ),
      );

      const order = await createOrderFixture(
        customer,
        shops.map((shop, idx) => ({ shop, owner: owners[idx] })),
      );

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: shops.map((shop, idx) => ({
          shop,
          shopOrderId: order.shopOrders[idx]._id,
        })),
        broadcastedRiders: [rider],
      });

      // Rider accepts assignment -> generates 5 unique pickup codes
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const updatedAssignment = await DeliveryAssignment.findById(assignment._id);
      expect(updatedAssignment!.pickups).toHaveLength(5);

      // Verify each restaurant pickup independently with its respective owner
      for (let i = 0; i < 5; i++) {
        const pickupStop = updatedAssignment!.pickups[i]!;
        const owner = owners[i]!;
        const res = await request(app)
          .post("/api/delivery/verifyPickupCode")
          .set("Authorization", owner.authHeader)
          .send({
            pickupCode: pickupStop.pickupCode,
            deliveryAssignmentId: assignment._id.toString(),
            shopOrderId: pickupStop.shopOrderId.toString(),
          });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.assignment.pickupStatus).toBe("pickedUp");
        expect(res.body.assignment.shopOrderId).toBe(pickupStop.shopOrderId.toString());
      }

      // Check final assignment state in DB
      const finalDoc = await DeliveryAssignment.findById(assignment._id);
      expect(finalDoc!.status).toBe("pickedUp");
      for (const stop of finalDoc!.pickups) {
        expect(stop.status).toBe("pickedUp");
        expect(stop.pickedUpAt).toBeDefined();
      }
    });
  });

  // =========================================================================
  // SCENARIO 6: Verification immediately updates only the corresponding stop to pickedUp
  // =========================================================================
  describe("Scenario 6: Verification immediately updates only the corresponding stop to pickedUp", () => {
    it("updates only the target stop to pickedUp and does not require a separate confirmPickup call", async () => {
      const customer = await createTestUser("user");
      const ownerA = await createTestUser("owner");
      const ownerB = await createTestUser("owner");
      const ownerC = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shopA = await createShopFixture(ownerA.user._id, "Shop A");
      const shopB = await createShopFixture(ownerB.user._id, "Shop B");
      const shopC = await createShopFixture(ownerC.user._id, "Shop C");

      const order = await createOrderFixture(customer, [
        { shop: shopA, owner: ownerA },
        { shop: shopB, owner: ownerB },
        { shop: shopC, owner: ownerC },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shopA, shopOrderId: order.shopOrders[0]._id },
          { shop: shopB, shopOrderId: order.shopOrders[1]._id },
          { shop: shopC, shopOrderId: order.shopOrders[2]._id },
        ],
        broadcastedRiders: [rider],
      });

      // Rider accepts
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const assignedDoc = await DeliveryAssignment.findById(assignment._id);
      const stopA = assignedDoc!.pickups[0]!;

      // Owner A verifies stop A
      const verifyRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", ownerA.authHeader)
        .send({
          pickupCode: stopA.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: stopA.shopOrderId.toString(),
        });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.success).toBe(true);
      expect(verifyRes.body.assignment.pickupStatus).toBe("pickedUp");

      // Verify in database: ONLY stop A transitioned; stop B and C remain pending
      const checkDoc = await DeliveryAssignment.findById(assignment._id);
      expect(checkDoc!.pickups[0]!.status).toBe("pickedUp");
      expect(checkDoc!.pickups[0]!.pickedUpAt).toBeDefined();

      expect(checkDoc!.pickups[1]!.status).toBe("pending");
      expect(checkDoc!.pickups[1]!.pickedUpAt).toBeUndefined();

      expect(checkDoc!.pickups[2]!.status).toBe("pending");
      expect(checkDoc!.pickups[2]!.pickedUpAt).toBeUndefined();
    });
  });

  // =========================================================================
  // SCENARIO 7: Incorrect pickup code rejection
  // =========================================================================
  describe("Scenario 7: Incorrect pickup code rejection", () => {
    it("rejects an invalid pickup code with 400 Bad Request and preserves pending status", async () => {
      const customer = await createTestUser("user");
      const ownerA = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shopA = await createShopFixture(ownerA.user._id, "Shop InvalidCode");

      const order = await createOrderFixture(customer, [{ shop: shopA, owner: ownerA }]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [{ shop: shopA, shopOrderId: order.shopOrders[0]._id }],
        broadcastedRiders: [rider],
      });

      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const assignedDoc = await DeliveryAssignment.findById(assignment._id);
      const stopA = assignedDoc!.pickups[0]!;

      // Send invalid code
      const verifyRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", ownerA.authHeader)
        .send({
          pickupCode: "WRONGCODE99",
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: stopA.shopOrderId.toString(),
        });

      expect(verifyRes.status).toBe(400);
      expect(verifyRes.body.success).toBe(false);
      expect(verifyRes.body.message).toBe("Invalid pickup code");

      // Database stop remains pending
      const checkDoc = await DeliveryAssignment.findById(assignment._id);
      expect(checkDoc!.pickups[0]!.status).toBe("pending");
      expect(checkDoc!.pickups[0]!.pickedUpAt).toBeUndefined();
    });
  });

  // =========================================================================
  // SCENARIO 8: Incorrect owner rejection
  // =========================================================================
  describe("Scenario 8: Incorrect owner rejection", () => {
    it("rejects an unauthorized owner with 403 Forbidden when verifying another shop's stop", async () => {
      const customer = await createTestUser("user");
      const ownerA = await createTestUser("owner");
      const ownerB = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shopA = await createShopFixture(ownerA.user._id, "Shop A Legit");
      const shopB = await createShopFixture(ownerB.user._id, "Shop B Imposter");

      const order = await createOrderFixture(customer, [
        { shop: shopA, owner: ownerA },
        { shop: shopB, owner: ownerB },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shopA, shopOrderId: order.shopOrders[0]._id },
          { shop: shopB, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const assignedDoc = await DeliveryAssignment.findById(assignment._id);
      const stopA = assignedDoc!.pickups[0]!;

      // Owner B attempts to verify Shop A's stop using Shop A's valid code
      const verifyRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", ownerB.authHeader)
        .send({
          pickupCode: stopA.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: stopA.shopOrderId.toString(),
        });

      expect(verifyRes.status).toBe(403);
      expect(verifyRes.body.success).toBe(false);
      expect(verifyRes.body.message).toBe("You are not authorized to verify this pickup");

      // Stop A remains pending
      const checkDoc = await DeliveryAssignment.findById(assignment._id);
      expect(checkDoc!.pickups[0]!.status).toBe("pending");
    });
  });

  // =========================================================================
  // SCENARIO 9: Duplicate pickup verification rejection
  // =========================================================================
  describe("Scenario 9: Duplicate pickup verification rejection", () => {
    it("rejects a second verification of an already picked-up stop with 409 Conflict", async () => {
      const customer = await createTestUser("user");
      const ownerA = await createTestUser("owner");
      const ownerB = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shopA = await createShopFixture(ownerA.user._id, "Shop Duplicate A");
      const shopB = await createShopFixture(ownerB.user._id, "Shop Duplicate B");

      const order = await createOrderFixture(customer, [
        { shop: shopA, owner: ownerA },
        { shop: shopB, owner: ownerB },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shopA, shopOrderId: order.shopOrders[0]._id },
          { shop: shopB, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const assignedDoc = await DeliveryAssignment.findById(assignment._id);
      const stopA = assignedDoc!.pickups[0]!;

      // First verification succeeds
      const firstRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", ownerA.authHeader)
        .send({
          pickupCode: stopA.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: stopA.shopOrderId.toString(),
        });

      expect(firstRes.status).toBe(200);

      // Second verification of the exact same stop must be rejected with 409
      const secondRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", ownerA.authHeader)
        .send({
          pickupCode: stopA.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: stopA.shopOrderId.toString(),
        });

      expect(secondRes.status).toBe(409);
      expect(secondRes.body.success).toBe(false);
      expect(secondRes.body.message).toBe("Pickup has already been completed for this restaurant");
    });
  });

  // =========================================================================
  // SCENARIO 10: Assignment-level status progression (accepted -> collecting -> pickedUp)
  // =========================================================================
  describe("Scenario 10: Assignment-level status progression (accepted -> collecting -> pickedUp)", () => {
    it("progresses assignment status through accepted -> collecting -> pickedUp across multiple stops", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const owner3 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Progression Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Progression Shop 2");
      const shop3 = await createShopFixture(owner3.user._id, "Progression Shop 3");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
        { shop: shop3, owner: owner3 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
          { shop: shop3, shopOrderId: order.shopOrders[2]._id },
        ],
        broadcastedRiders: [rider],
      });

      // 1. Acceptance -> status 'accepted'
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      let doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.status).toBe("accepted");

      // 2. Stop 1 verified -> status 'collecting'
      const res1 = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner1.authHeader)
        .send({
          pickupCode: doc!.pickups[0]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[0]!.shopOrderId.toString(),
        });

      expect(res1.status).toBe(200);
      expect(res1.body.assignment.assignmentStatus).toBe("collecting");
      doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.status).toBe("collecting");

      // 3. Stop 2 verified -> status remains 'collecting'
      const res2 = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner2.authHeader)
        .send({
          pickupCode: doc!.pickups[1]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[1]!.shopOrderId.toString(),
        });

      expect(res2.status).toBe(200);
      expect(res2.body.assignment.assignmentStatus).toBe("collecting");
      doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.status).toBe("collecting");

      // 4. Stop 3 (last stop) verified -> status becomes 'pickedUp'
      const res3 = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner3.authHeader)
        .send({
          pickupCode: doc!.pickups[2]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[2]!.shopOrderId.toString(),
        });

      expect(res3.status).toBe(200);
      expect(res3.body.assignment.assignmentStatus).toBe("pickedUp");
      doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.status).toBe("pickedUp");
      expect(doc!.pickedUpAt).toBeDefined();
    });
  });

  // =========================================================================
  // SCENARIO 11: Single-restaurant combined assignment direct transition
  // =========================================================================
  describe("Scenario 11: Single-restaurant combined assignment direct transition", () => {
    it("transitions directly from accepted to pickedUp, skipping collecting for 1-stop assignments", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Single Stop Combined Shop");

      const order = await createOrderFixture(customer, [{ shop: shop1, owner: owner1 }]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [{ shop: shop1, shopOrderId: order.shopOrders[0]._id }],
        broadcastedRiders: [rider],
      });

      // Rider accepts -> status 'accepted'
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      let doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.status).toBe("accepted");

      // Owner verifies stop 1 -> status transitions directly to 'pickedUp'
      const res = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner1.authHeader)
        .send({
          pickupCode: doc!.pickups[0]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[0]!.shopOrderId.toString(),
        });

      expect(res.status).toBe(200);
      expect(res.body.assignment.assignmentStatus).toBe("pickedUp");

      doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.status).toBe("pickedUp");
      expect(doc!.pickedUpAt).toBeDefined();
    });
  });

  // =========================================================================
  // SCENARIO 12: Customer OTP rejection while pickups are incomplete
  // =========================================================================
  describe("Scenario 12: Customer OTP rejection while pickups are incomplete", () => {
    it("rejects delivery OTP requests with 409 Conflict until all pickups in pickups[] are completed", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Incomplete Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Incomplete Shop 2");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      // Rider accepts
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      // Attempt OTP request before ANY pickups -> 409
      const earlyOtpRes = await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      expect(earlyOtpRes.status).toBe(409);
      expect(earlyOtpRes.body.success).toBe(false);
      expect(earlyOtpRes.body.message).toBe(
        "Cannot request delivery OTP until all restaurant pickups are completed",
      );

      // Verify Stop 1 only
      const doc = await DeliveryAssignment.findById(assignment._id);
      await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner1.authHeader)
        .send({
          pickupCode: doc!.pickups[0]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[0]!.shopOrderId.toString(),
        });

      // Assignment is now 'collecting' (1/2 stops pickedUp)
      // Attempt OTP request again -> still 409
      const partialOtpRes = await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      expect(partialOtpRes.status).toBe(409);
      expect(partialOtpRes.body.success).toBe(false);
      expect(partialOtpRes.body.message).toBe(
        "Cannot request delivery OTP until all restaurant pickups are completed",
      );

      const checkDoc = await DeliveryAssignment.findById(assignment._id);
      expect(checkDoc!.deliveryOtp).toBeUndefined();
    });
  });

  // =========================================================================
  // SCENARIO 13: Successful final customer OTP verification
  // =========================================================================
  describe("Scenario 13: Successful final customer OTP verification", () => {
    it("completes the delivery and parent order upon successful final delivery OTP verification", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Final OTP Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Final OTP Shop 2");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      // Accept
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      let doc = await DeliveryAssignment.findById(assignment._id);

      // Verify stop 1
      await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner1.authHeader)
        .send({
          pickupCode: doc!.pickups[0]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[0]!.shopOrderId.toString(),
        });

      // Verify stop 2
      await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner2.authHeader)
        .send({
          pickupCode: doc!.pickups[1]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[1]!.shopOrderId.toString(),
        });

      // Request OTP
      const otpRequestRes = await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      expect(otpRequestRes.status).toBe(200);
      expect(otpRequestRes.body.success).toBe(true);

      // Fetch generated OTP from DB
      doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.deliveryOtp).toBeDefined();
      expect(doc!.deliveryOtp!.length).toBe(6);

      // Verify OTP
      const otpVerifyRes = await request(app)
        .patch(`/api/delivery/${assignment._id}/verifyDeliveryOtp`)
        .set("Authorization", rider.authHeader)
        .send({ deliveryOtp: doc!.deliveryOtp });

      expect(otpVerifyRes.status).toBe(200);
      expect(otpVerifyRes.body.success).toBe(true);
      expect(otpVerifyRes.body.assignment.status).toBe("delivered");

      // Verify assignment in database
      const finalAssignment = await DeliveryAssignment.findById(assignment._id);
      expect(finalAssignment!.status).toBe("delivered");
      expect(finalAssignment!.deliveredAt).toBeDefined();
      expect(finalAssignment!.deliveryOtp).toBeUndefined();

      // Verify parent order in database
      const finalOrder = await Order.findById(order._id);
      expect(finalOrder!.orderStatus).toBe("delivered");
      expect(finalOrder!.deliveredAt).toBeDefined();
      expect(finalOrder!.shopOrders[0]!.orderStatus).toBe("delivered");
      expect(finalOrder!.shopOrders[1]!.orderStatus).toBe("delivered");
    });
  });

  // =========================================================================
  // SCENARIO 14: Cancelled shopOrders remain cancelled after final OTP
  // =========================================================================
  describe("Scenario 14: Cancelled shopOrders remain cancelled after final OTP", () => {
    it("never overwrites cancelled sub-orders when marking delivered shopOrders", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const owner3 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Cancelled Shop A");
      const shop2 = await createShopFixture(owner2.user._id, "Active Shop B");
      const shop3 = await createShopFixture(owner3.user._id, "Active Shop C");

      // Create order with Shop 1 cancelled and Shops 2 & 3 outForDelivery
      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "cancelled" },
        { shop: shop2, owner: owner2, status: "outForDelivery" },
        { shop: shop3, owner: owner3, status: "outForDelivery" },
      ]);

      const cancelledShopOrderId = order.shopOrders[0]._id;
      const activeShopOrder2Id = order.shopOrders[1]._id;
      const activeShopOrder3Id = order.shopOrders[2]._id;

      // Combined assignment contains only active shops 2 and 3
      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop2, shopOrderId: activeShopOrder2Id },
          { shop: shop3, shopOrderId: activeShopOrder3Id },
        ],
        broadcastedRiders: [rider],
      });

      // Accept
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      let doc = await DeliveryAssignment.findById(assignment._id);

      // Verify stop 2
      await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner2.authHeader)
        .send({
          pickupCode: doc!.pickups[0]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: activeShopOrder2Id.toString(),
        });

      // Verify stop 3
      await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner3.authHeader)
        .send({
          pickupCode: doc!.pickups[1]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: activeShopOrder3Id.toString(),
        });

      // Request and verify delivery OTP
      await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      doc = await DeliveryAssignment.findById(assignment._id);

      const verifyOtpRes = await request(app)
        .patch(`/api/delivery/${assignment._id}/verifyDeliveryOtp`)
        .set("Authorization", rider.authHeader)
        .send({ deliveryOtp: doc!.deliveryOtp });

      expect(verifyOtpRes.status).toBe(200);

      // Assert that Shop A remains cancelled in database!
      const finalOrder = await Order.findById(order._id);
      const shopOrderA = finalOrder!.shopOrders.find(
        (so) => so._id.toString() === cancelledShopOrderId.toString(),
      );
      const shopOrderB = finalOrder!.shopOrders.find(
        (so) => so._id.toString() === activeShopOrder2Id.toString(),
      );
      const shopOrderC = finalOrder!.shopOrders.find(
        (so) => so._id.toString() === activeShopOrder3Id.toString(),
      );

      expect(shopOrderA!.orderStatus).toBe("cancelled");
      expect(shopOrderB!.orderStatus).toBe("delivered");
      expect(shopOrderC!.orderStatus).toBe("delivered");
    });
  });

  // =========================================================================
  // SCENARIO 15: Correct parent order status after delivery
  // =========================================================================
  describe("Scenario 15: Correct parent order status after delivery", () => {
    it("recalculates parent order status via calculateParentOrderStatus so delivered portions yield delivered parent", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop1 = await createShopFixture(owner1.user._id, "Order Aggregation Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Order Aggregation Shop 2");

      // Shop 1 was cancelled, Shop 2 outForDelivery
      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "cancelled" },
        { shop: shop2, owner: owner2, status: "outForDelivery" },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [{ shop: shop2, shopOrderId: order.shopOrders[1]._id }],
        broadcastedRiders: [rider],
      });

      // Accept
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      let doc = await DeliveryAssignment.findById(assignment._id);

      // Verify stop
      await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner2.authHeader)
        .send({
          pickupCode: doc!.pickups[0]!.pickupCode,
          deliveryAssignmentId: assignment._id.toString(),
          shopOrderId: doc!.pickups[0]!.shopOrderId.toString(),
        });

      // Request and verify OTP
      await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      doc = await DeliveryAssignment.findById(assignment._id);

      await request(app)
        .patch(`/api/delivery/${assignment._id}/verifyDeliveryOtp`)
        .set("Authorization", rider.authHeader)
        .send({ deliveryOtp: doc!.deliveryOtp });

      // Because Shop 1 is cancelled and Shop 2 is delivered, calculateParentOrderStatus returns 'delivered'
      const finalOrder = await Order.findById(order._id);
      expect(finalOrder!.orderStatus).toBe("delivered");
      expect(finalOrder!.deliveredAt).toBeDefined();
    });
  });

  // =========================================================================
  // SCENARIO 16: Existing legacy delivery lifecycle regression
  // =========================================================================
  describe("Scenario 16: Existing legacy delivery lifecycle regression", () => {
    it("fully preserves the legacy delivery lifecycle (accept -> verify read-only -> confirm handover -> OTP -> delivered)", async () => {
      const customer = await createTestUser("user");
      const owner = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      const shop = await createShopFixture(owner.user._id, "Legacy Workflow Regression Shop");

      const order = await createOrderFixture(customer, [{ shop, owner, status: "outForDelivery" }]);
      const shopOrderId = order.shopOrders[0]._id;

      const legacyAssignment = await createLegacyAssignmentFixture({
        order,
        shop,
        shopOrderId,
        broadcastedRiders: [rider],
      });

      // 1. Rider accepts legacy assignment
      const acceptRes = await request(app)
        .patch(`/api/delivery/${legacyAssignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.success).toBe(true);
      expect(acceptRes.body.assignment.status).toBe("accepted");
      expect(acceptRes.body.assignment.pickupCode).toBeDefined();

      const pickupCode = acceptRes.body.assignment.pickupCode;

      // 2. Owner verifies pickup code (READ-ONLY in legacy flow)
      const verifyRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", owner.authHeader)
        .send({ pickupCode });

      expect(verifyRes.status).toBe(200);
      expect(verifyRes.body.success).toBe(true);
      expect(verifyRes.body.assignment.assignmentType).toBe("legacy");
      expect(verifyRes.body.assignment.deliveryAssignmentId).toBe(legacyAssignment._id.toString());

      // Status must still be 'accepted' in DB
      let doc = await DeliveryAssignment.findById(legacyAssignment._id);
      expect(doc!.status).toBe("accepted");

      // 3. Owner confirms pickup handover
      const confirmRes = await request(app)
        .patch(`/api/delivery/${legacyAssignment._id}/confirmPickup`)
        .set("Authorization", owner.authHeader);

      expect(confirmRes.status).toBe(200);
      expect(confirmRes.body.success).toBe(true);
      expect(confirmRes.body.assignment.status).toBe("pickedUp");

      doc = await DeliveryAssignment.findById(legacyAssignment._id);
      expect(doc!.status).toBe("pickedUp");

      // 4. Rider requests delivery OTP
      const requestOtpRes = await request(app)
        .post(`/api/delivery/${legacyAssignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      expect(requestOtpRes.status).toBe(200);

      doc = await DeliveryAssignment.findById(legacyAssignment._id);
      expect(doc!.deliveryOtp).toBeDefined();

      // 5. Rider verifies delivery OTP
      const verifyOtpRes = await request(app)
        .patch(`/api/delivery/${legacyAssignment._id}/verifyDeliveryOtp`)
        .set("Authorization", rider.authHeader)
        .send({ deliveryOtp: doc!.deliveryOtp });

      expect(verifyOtpRes.status).toBe(200);
      expect(verifyOtpRes.body.assignment.status).toBe("delivered");

      // 6. DB order and assignment are delivered
      const finalDoc = await DeliveryAssignment.findById(legacyAssignment._id);
      expect(finalDoc!.status).toBe("delivered");

      const finalOrder = await Order.findById(order._id);
      expect(finalOrder!.orderStatus).toBe("delivered");
      expect(finalOrder!.shopOrders[0]!.orderStatus).toBe("delivered");
    });
  });

  // =========================================================================
  // SCENARIO 17: Cross-format identical pickup-code collision test
  // =========================================================================
  describe("Scenario 17: Cross-format identical pickup-code collision test", () => {
    it("safely disambiguates between identical pickup codes across legacy and combined formats", async () => {
      const customer = await createTestUser("user");
      const legacyOwner = await createTestUser("owner");
      const combinedOwner = await createTestUser("owner");
      const rider1 = await createTestUser("deliveryBoy");
      const rider2 = await createTestUser("deliveryBoy");

      const collisionCode = "COLLIDE99";

      const legacyShop = await createShopFixture(legacyOwner.user._id, "Collision Legacy Shop");
      const combinedShop = await createShopFixture(combinedOwner.user._id, "Collision Combined Shop");

      const legacyOrder = await createOrderFixture(customer, [
        { shop: legacyShop, owner: legacyOwner },
      ]);
      const combinedOrder = await createOrderFixture(customer, [
        { shop: combinedShop, owner: combinedOwner },
      ]);

      const legacyShopOrderId = legacyOrder.shopOrders[0]._id;
      const combinedShopOrderId = combinedOrder.shopOrders[0]._id;

      // Seed an accepted legacy assignment with collisionCode
      const legacyAssignment = await createLegacyAssignmentFixture({
        order: legacyOrder,
        shop: legacyShop,
        shopOrderId: legacyShopOrderId,
        status: "accepted",
        assignedTo: rider1,
        acceptedAt: new Date(),
        pickupCode: collisionCode,
      });

      // Seed an accepted combined assignment where stop 1 has collisionCode
      const combinedAssignment = await createCombinedAssignmentFixture({
        order: combinedOrder,
        shopsData: [
          {
            shop: combinedShop,
            shopOrderId: combinedShopOrderId,
            pickupCode: collisionCode,
            pickupStatus: "pending",
          },
        ],
        status: "accepted",
        assignedTo: rider2,
        acceptedAt: new Date(),
      });

      // 1. Verify combined stop using (pickupCode + deliveryAssignmentId + shopOrderId)
      const combinedVerifyRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", combinedOwner.authHeader)
        .send({
          pickupCode: collisionCode,
          deliveryAssignmentId: combinedAssignment._id.toString(),
          shopOrderId: combinedShopOrderId.toString(),
        });

      expect(combinedVerifyRes.status).toBe(200);
      expect(combinedVerifyRes.body.assignment.assignmentType).toBe("combined");
      expect(combinedVerifyRes.body.assignment.deliveryAssignmentId).toBe(
        combinedAssignment._id.toString(),
      );

      // Combined stop is now pickedUp
      const checkCombinedDoc = await DeliveryAssignment.findById(combinedAssignment._id);
      expect(checkCombinedDoc!.pickups[0]!.status).toBe("pickedUp");

      // Legacy assignment is completely untouched and still accepted
      const checkLegacyDoc = await DeliveryAssignment.findById(legacyAssignment._id);
      expect(checkLegacyDoc!.status).toBe("accepted");
      expect(checkLegacyDoc!.pickupCode).toBe(collisionCode);

      // 2. Verify legacy stop using legacy read-only endpoint (pickupCode only)
      const legacyVerifyRes = await request(app)
        .post("/api/delivery/verifyPickupCode")
        .set("Authorization", legacyOwner.authHeader)
        .send({ pickupCode: collisionCode });

      expect(legacyVerifyRes.status).toBe(200);
      expect(legacyVerifyRes.body.assignment.assignmentType).toBe("legacy");
      expect(legacyVerifyRes.body.assignment.deliveryAssignmentId).toBe(
        legacyAssignment._id.toString(),
      );
    });
  });

  // =========================================================================
  // SCENARIO 18: Concurrent multi-pickup verification & conflict resolution
  // =========================================================================
  describe("Scenario 18: Concurrent multi-pickup verification & conflict resolution", () => {
    it("deterministically handles version conflict during pickup verification and resolves via reload retry", async () => {
      const customer = await createTestUser("user");
      const rider = await createTestUser("deliveryBoy");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Conflict Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Conflict Shop 2");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      // Rider accepts assignment -> generates pickup codes
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const acceptedDoc = await DeliveryAssignment.findById(assignment._id);
      const code1 = acceptedDoc!.pickups[0]!.pickupCode!;

      // Deterministic conflict injection:
      // Hook findById so that during Owner 1's FIRST findById call,
      // a competing database modification occurs (updating Stop 2 and incrementing __v)
      // before Owner 1 executes findOneAndUpdate.
      let conflictInjected = false;
      const originalFindById = DeliveryAssignment.findById.bind(DeliveryAssignment);
      vi.spyOn(DeliveryAssignment, "findById").mockImplementation((async (...args: any[]) => {
        const doc = await (originalFindById as any)(...args);
        // Only inject on the target deliveryAssignmentId and only on the first call
        if (
          !conflictInjected &&
          args[0]?.toString() === assignment._id.toString()
        ) {
          conflictInjected = true;
          // Competing update: Owner 2 completes Stop 2 directly in the database
          await DeliveryAssignment.updateOne(
            { _id: assignment._id },
            {
              $set: {
                "pickups.1.status": "pickedUp",
                "pickups.1.pickedUpAt": new Date(),
                status: "collecting",
              },
              $inc: { __v: 1 },
            },
          );
        }
        return doc;
      }) as any);

      try {
        // Owner 1 verifies Stop 1.
        // The first attempt will read __v: 0 (from stale doc),
        // but DB now has __v: 1 due to the injected concurrent update.
        // The atomic update will encounter a version mismatch, reload, and retry!
        const res1 = await request(app)
          .post("/api/delivery/verifyPickupCode")
          .set("Authorization", owner1.authHeader)
          .send({
            pickupCode: code1,
            deliveryAssignmentId: assignment._id.toString(),
            shopOrderId: order.shopOrders[0]._id.toString(),
          });

        expect(conflictInjected).toBe(true);
        expect(res1.status).toBe(200);
        expect(res1.body.success).toBe(true);
        expect(res1.body.assignment.pickupStatus).toBe("pickedUp");
      } finally {
        vi.restoreAllMocks();
      }

      // Assert both pickups are preserved in the DB
      const finalDoc = await DeliveryAssignment.findById(assignment._id);
      expect(finalDoc!.pickups[0]!.status).toBe("pickedUp");
      expect(finalDoc!.pickups[1]!.status).toBe("pickedUp");
      // Overall status must be pickedUp because both stops are now completed
      expect(finalDoc!.status).toBe("pickedUp");

      // Verify the rider can now request the delivery OTP
      const otpRes = await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      expect(otpRes.status).toBe(200);
      expect(otpRes.body.success).toBe(true);
      expect(otpRes.body.message).toBe("Delivery OTP sent successfully");
    });

    it("handles simultaneous verification by two different owners via Promise.all preserving both stops and transitioning to pickedUp", async () => {
      const customer = await createTestUser("user");
      const rider = await createTestUser("deliveryBoy");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Simultaneous Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Simultaneous Shop 2");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      // Rider accepts assignment -> generates pickup codes
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const acceptedDoc = await DeliveryAssignment.findById(assignment._id);
      const code1 = acceptedDoc!.pickups[0]!.pickupCode!;
      const code2 = acceptedDoc!.pickups[1]!.pickupCode!;

      // Fire simultaneous pickup verification requests
      const [res1, res2] = await Promise.all([
        request(app)
          .post("/api/delivery/verifyPickupCode")
          .set("Authorization", owner1.authHeader)
          .send({
            pickupCode: code1,
            deliveryAssignmentId: assignment._id.toString(),
            shopOrderId: order.shopOrders[0]._id.toString(),
          }),
        request(app)
          .post("/api/delivery/verifyPickupCode")
          .set("Authorization", owner2.authHeader)
          .send({
            pickupCode: code2,
            deliveryAssignmentId: assignment._id.toString(),
            shopOrderId: order.shopOrders[1]._id.toString(),
          }),
      ]);

      expect(res1.status).toBe(200);
      expect(res1.body.success).toBe(true);
      expect(res1.body.assignment.pickupStatus).toBe("pickedUp");

      expect(res2.status).toBe(200);
      expect(res2.body.success).toBe(true);
      expect(res2.body.assignment.pickupStatus).toBe("pickedUp");

      // Verify the assignment in DB
      const finalDoc = await DeliveryAssignment.findById(assignment._id);
      expect(finalDoc!.pickups[0]!.status).toBe("pickedUp");
      expect(finalDoc!.pickups[1]!.status).toBe("pickedUp");
      expect(finalDoc!.status).toBe("pickedUp");

      // Rider can now request customer OTP
      const otpRes = await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      expect(otpRes.status).toBe(200);
      expect(otpRes.body.success).toBe(true);
    });

    it("rejects concurrent duplicate verification of the same pickup stop so it cannot complete twice", async () => {
      const customer = await createTestUser("user");
      const rider = await createTestUser("deliveryBoy");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Duplicate Verification Shop 1");
      const shop2 = await createShopFixture(owner2.user._id, "Duplicate Verification Shop 2");

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1 },
        { shop: shop2, owner: owner2 },
      ]);

      const assignment = await createCombinedAssignmentFixture({
        order,
        shopsData: [
          { shop: shop1, shopOrderId: order.shopOrders[0]._id },
          { shop: shop2, shopOrderId: order.shopOrders[1]._id },
        ],
        broadcastedRiders: [rider],
      });

      // Rider accepts assignment
      await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      const acceptedDoc = await DeliveryAssignment.findById(assignment._id);
      const code1 = acceptedDoc!.pickups[0]!.pickupCode!;

      // Fire concurrent duplicate verification for Shop 1 with same credentials & code
      const [resA, resB] = await Promise.all([
        request(app)
          .post("/api/delivery/verifyPickupCode")
          .set("Authorization", owner1.authHeader)
          .send({
            pickupCode: code1,
            deliveryAssignmentId: assignment._id.toString(),
            shopOrderId: order.shopOrders[0]._id.toString(),
          }),
        request(app)
          .post("/api/delivery/verifyPickupCode")
          .set("Authorization", owner1.authHeader)
          .send({
            pickupCode: code1,
            deliveryAssignmentId: assignment._id.toString(),
            shopOrderId: order.shopOrders[0]._id.toString(),
          }),
      ]);

      const statuses = [resA.status, resB.status].sort();
      // Exactly one must succeed (200) and one must be rejected (409 Conflict)
      expect(statuses).toEqual([200, 409]);

      const conflictRes = resA.status === 409 ? resA : resB;
      expect(conflictRes.body.success).toBe(false);
      expect(conflictRes.body.message).toBe(
        "Pickup has already been completed for this restaurant",
      );

      // Verify DB state for stop 1 is pickedUp (not duplicated or corrupted)
      const doc = await DeliveryAssignment.findById(assignment._id);
      expect(doc!.pickups[0]!.status).toBe("pickedUp");
      // Stop 2 remains pending
      expect(doc!.pickups[1]!.status).toBe("pending");
      expect(doc!.status).toBe("collecting");
    });
  });
});
