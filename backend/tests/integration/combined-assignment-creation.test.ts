import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";
import { Order } from "../../src/models/order.model.js";
import { User } from "../../src/models/user.model.js";
import { Item } from "../../src/models/item.modal.js";
import { DeliveryAssignment } from "../../src/models/deliveryAssignment.model.js";
import {
  handleOrderDeliveryDispatch,
  isValidGeoLocation,
} from "../../src/services/deliveryAssignment.service.js";
import { setIO } from "../../src/socket/io.js";

describe("Integration Tests: Parent-Order Readiness Barrier & Combined Assignment Creation (Phase 4)", () => {
  const app = createTestApp();

  beforeEach(async () => {
    await DeliveryAssignment.deleteMany({});
    await Order.deleteMany({});
    await Shop.deleteMany({});
    await Item.deleteMany({});
    await User.deleteMany({});
  });

  // Helper to create a test item
  const createItemFixture = async (
    shopId: mongoose.Types.ObjectId,
    name: string,
    price: number = 150,
  ) => {
    return (await Item.create({
      name,
      description: `Delicious ${name}`,
      image: {
        url: "https://example.com/item.jpg",
        publicId: `items/${name.toLowerCase().replace(/\s+/g, "-")}`,
      },
      shop: shopId,
      category: "Main Courses",
      price,
      foodType: "veg",
      isAvailable: true,
    })) as any;
  };

  // Helper to create a test shop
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
    }>,
  ) => {
    const shopOrders = shopsData.map(({ shop, owner, status }) => ({
      _id: new mongoose.Types.ObjectId(),
      shop: shop._id,
      owner: owner.user._id,
      items: [
        {
          item: new mongoose.Types.ObjectId(),
          name: `${shop.name} Dish`,
          image: "https://example.com/dish.jpg",
          price: 150,
          quantity: 1,
          subtotal: 150,
        },
      ],
      itemTotal: 150,
      orderStatus: (status || "placed") as
        | "placed"
        | "preparing"
        | "outForDelivery"
        | "delivered"
        | "cancelled",
    }));

    const totalAmount = shopOrders.reduce((sum, so) => sum + so.itemTotal, 0);

    const order = (await Order.create({
      user: customer.user._id,
      shopOrders,
      deliveryAddress: {
        text: "77 Park Street, Kolkata",
        latitude: 22.56,
        longitude: 88.36,
      },
      pricing: {
        itemTotal: totalAmount,
        deliveryFee: 40,
        discount: 0,
        totalAmount: totalAmount + 40,
      },
      orderStatus: "placed",
    })) as any;

    return order;
  };

  // =========================================================================
  // SCENARIO 1: In-Flight Legacy Order Handover
  // =========================================================================
  describe("Scenario 1: In-Flight Legacy Order Handover", () => {
    it("preserves legacy assignment creation for remaining shop order when an in-flight order already has a legacy assignment", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      // Rider near Shop 2
      await User.findByIdAndUpdate(rider.user._id, {
        currentLocation: { type: "Point", coordinates: [88.36, 22.56] },
      });

      const shop1 = await createShopFixture(owner1.user._id, "Legacy Tandoor", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Legacy Wok", [88.36, 22.56]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "outForDelivery" },
        { shop: shop2, owner: owner2, status: "preparing" },
      ]);

      const shopOrder1Id = order.shopOrders[0]!._id;
      const shopOrder2Id = order.shopOrders[1]!._id;

      // Seed an existing legacy assignment for shop 1 (simulating pre-Phase 4 deployment)
      await DeliveryAssignment.create({
        orderId: order._id,
        assignmentType: "legacy",
        shopId: shop1._id,
        shopOrderId: shopOrder1Id,
        assignedTo: null,
        status: "available",
      });

      // Owner 2 marks Shop 2 ready (preparing -> outForDelivery) post-Phase 4
      const res = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Verify that Shop 2 received a legacy assignment, NOT a combined assignment
      const legacyAssignments = await DeliveryAssignment.find({
        orderId: order._id,
      });

      expect(legacyAssignments.length).toBe(2);

      const shop2Assignment = legacyAssignments.find(
        (a) => a.shopOrderId?.toString() === shopOrder2Id.toString(),
      );
      expect(shop2Assignment).toBeDefined();
      expect(shop2Assignment?.assignmentType).toBe("legacy");
      expect(shop2Assignment?.shopId?.toString()).toBe(shop2._id.toString());
      expect(shop2Assignment?.pickups).toHaveLength(0);

      // Assert zero combined assignments exist for this order
      const combinedCount = await DeliveryAssignment.countDocuments({
        orderId: order._id,
        assignmentType: "combined",
      });
      expect(combinedCount).toBe(0);
    });
  });

  // =========================================================================
  // SCENARIO 2: Multiple Legacy Assignments for One Order
  // =========================================================================
  describe("Scenario 2: Multiple Legacy Assignments for One Order", () => {
    it("allows multiple legacy assignments to coexist under the partial unique index", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Shop One", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Shop Two", [88.36, 22.56]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "outForDelivery" },
        { shop: shop2, owner: owner2, status: "outForDelivery" },
      ]);

      const so1Id = order.shopOrders[0]!._id;
      const so2Id = order.shopOrders[1]!._id;

      // Create two legacy assignments for the same parent order
      const a1 = await DeliveryAssignment.create({
        orderId: order._id,
        assignmentType: "legacy",
        shopId: shop1._id,
        shopOrderId: so1Id,
        status: "available",
      });

      const a2 = await DeliveryAssignment.create({
        orderId: order._id,
        assignmentType: "legacy",
        shopId: shop2._id,
        shopOrderId: so2Id,
        status: "available",
      });

      expect(a1._id).toBeDefined();
      expect(a2._id).toBeDefined();
      expect(a1._id.toString()).not.toBe(a2._id.toString());

      // Attempting to create duplicate for the SAME shopOrderId should fail with code 11000
      let duplicateError: any;
      try {
        await DeliveryAssignment.create({
          orderId: order._id,
          assignmentType: "legacy",
          shopId: shop1._id,
          shopOrderId: so1Id,
          status: "available",
        });
      } catch (err: any) {
        duplicateError = err;
      }

      expect(duplicateError).toBeDefined();
      expect(duplicateError.code).toBe(11000);
    });
  });

  // =========================================================================
  // SCENARIO 3: Pre-Deployment Order with 0 Assignments
  // =========================================================================
  describe("Scenario 3: Pre-Deployment Order with 0 Assignments", () => {
    it("treats an order with 0 existing assignments as combined mode and creates 1 combined assignment upon full readiness", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Shop 1", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Shop 2", [88.36, 22.56]);

      // Order created before deployment with 0 assignments, placed status
      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "placed" },
        { shop: shop2, owner: owner2, status: "placed" },
      ]);

      const so1Id = order.shopOrders[0]!._id;
      const so2Id = order.shopOrders[1]!._id;

      // Owner 1 advances to preparing
      await request(app)
        .patch(`/api/order/${order._id}/${so1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      // Owner 2 advances to preparing
      await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "preparing" });

      // Owner 1 advances to outForDelivery
      await request(app)
        .patch(`/api/order/${order._id}/${so1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "outForDelivery" });

      // No assignment yet because Shop 2 is still preparing
      expect(await DeliveryAssignment.countDocuments({ orderId: order._id })).toBe(0);

      // Owner 2 advances to outForDelivery -> barrier unlocked!
      const finalRes = await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      expect(finalRes.status).toBe(200);

      // Exactly 1 combined assignment created
      const assignments = await DeliveryAssignment.find({ orderId: order._id });
      expect(assignments.length).toBe(1);
      const combined = assignments[0]!;
      expect(combined.assignmentType).toBe("combined");
      expect(combined.status).toBe("available");
      expect(combined.pickups).toHaveLength(2);
      expect(combined.pickups[0]!.shop.toString()).toBe(shop1._id.toString());
      expect(combined.pickups[1]!.shop.toString()).toBe(shop2._id.toString());
    });
  });

  // =========================================================================
  // SCENARIO 4: No Legacy / Combined Overlap
  // =========================================================================
  describe("Scenario 4: No Legacy / Combined Overlap", () => {
    it("ensures an order with an existing legacy assignment never creates a combined assignment", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Shop A", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Shop B", [88.36, 22.56]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "outForDelivery" },
        { shop: shop2, owner: owner2, status: "preparing" },
      ]);

      const so1Id = order.shopOrders[0]!._id;
      const so2Id = order.shopOrders[1]!._id;

      // Seed legacy assignment for Shop A
      await DeliveryAssignment.create({
        orderId: order._id,
        assignmentType: "legacy",
        shopId: shop1._id,
        shopOrderId: so1Id,
        status: "available",
      });

      // Owner B marks ready
      await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      // Check total combined assignments
      const combinedCount = await DeliveryAssignment.countDocuments({
        orderId: order._id,
        assignmentType: "combined",
      });
      expect(combinedCount).toBe(0);

      // Both should be legacy assignments
      const allAssignments = await DeliveryAssignment.find({ orderId: order._id });
      expect(allAssignments.length).toBe(2);
      expect(allAssignments.every((a) => a.assignmentType === "legacy")).toBe(true);
    });
  });

  // =========================================================================
  // SCENARIO 5: Single-Restaurant Combined Order
  // =========================================================================
  describe("Scenario 5: Single-Restaurant Combined Order", () => {
    it("creates exactly 1 combined assignment with 1 pickup stop for a single-restaurant order", async () => {
      const customer = await createTestUser("user");
      const owner = await createTestUser("owner");

      const shop = await createShopFixture(owner.user._id, "Solo Cafe", [88.35, 22.55]);
      const order = await createOrderFixture(customer, [
        { shop, owner, status: "placed" },
      ]);
      const soId = order.shopOrders[0]!._id;

      // Advance placed -> preparing
      await request(app)
        .patch(`/api/order/${order._id}/${soId}/status`)
        .set("Authorization", owner.authHeader)
        .send({ status: "preparing" });

      expect(await DeliveryAssignment.countDocuments({ orderId: order._id })).toBe(0);

      // Advance preparing -> outForDelivery
      const res = await request(app)
        .patch(`/api/order/${order._id}/${soId}/status`)
        .set("Authorization", owner.authHeader)
        .send({ status: "outForDelivery" });

      expect(res.status).toBe(200);

      const assignments = await DeliveryAssignment.find({ orderId: order._id });
      expect(assignments.length).toBe(1);
      const assignment = assignments[0]!;
      expect(assignment.assignmentType).toBe("combined");
      expect(assignment.status).toBe("available");
      expect(assignment.pickups).toHaveLength(1);
      expect(assignment.pickups[0]!.shopOrderId.toString()).toBe(soId.toString());
      expect(assignment.pickups[0]!.shopName).toBe("Solo Cafe");
      expect(assignment.pickups[0]!.items).toHaveLength(1);
    });
  });

  // =========================================================================
  // SCENARIO 6: Multi-Restaurant Readiness Barrier
  // =========================================================================
  describe("Scenario 6: Multi-Restaurant Readiness Barrier", () => {
    it("creates zero assignments when 1 or 2 shops of a 3-shop order are ready, and exactly 1 assignment when the 3rd becomes ready", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const owner3 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Resto 1", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Resto 2", [88.36, 22.56]);
      const shop3 = await createShopFixture(owner3.user._id, "Resto 3", [88.37, 22.57]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "placed" },
        { shop: shop2, owner: owner2, status: "placed" },
        { shop: shop3, owner: owner3, status: "placed" },
      ]);

      const [so1Id, so2Id, so3Id] = order.shopOrders.map((so: any) => so._id);

      // Move all to preparing
      for (const [owner, soId] of [
        [owner1, so1Id],
        [owner2, so2Id],
        [owner3, so3Id],
      ] as const) {
        await request(app)
          .patch(`/api/order/${order._id}/${soId}/status`)
          .set("Authorization", owner.authHeader)
          .send({ status: "preparing" });
      }

      // Step 1: Owner 1 marks outForDelivery
      await request(app)
        .patch(`/api/order/${order._id}/${so1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "outForDelivery" });
      expect(await DeliveryAssignment.countDocuments({ orderId: order._id })).toBe(0);

      // Step 2: Owner 2 marks outForDelivery
      await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });
      expect(await DeliveryAssignment.countDocuments({ orderId: order._id })).toBe(0);

      // Step 3: Owner 3 marks outForDelivery -> Barrier complete!
      const res3 = await request(app)
        .patch(`/api/order/${order._id}/${so3Id}/status`)
        .set("Authorization", owner3.authHeader)
        .send({ status: "outForDelivery" });

      expect(res3.status).toBe(200);

      // Exactly 1 combined assignment with 3 pickup stops
      const assignments = await DeliveryAssignment.find({ orderId: order._id });
      expect(assignments.length).toBe(1);
      expect(assignments[0]!.assignmentType).toBe("combined");
      expect(assignments[0]!.pickups).toHaveLength(3);
    });
  });

  // =========================================================================
  // SCENARIO 7: Cancelled Restaurant Exclusion
  // =========================================================================
  describe("Scenario 7: Cancelled Restaurant Exclusion", () => {
    it("unlocks barrier when all non-cancelled portions are ready and excludes cancelled portions from pickups[]", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const owner3 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Active Shop 1", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Active Shop 2", [88.36, 22.56]);
      const shop3 = await createShopFixture(owner3.user._id, "Cancelled Shop 3", [88.37, 22.57]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "preparing" },
        { shop: shop2, owner: owner2, status: "preparing" },
        { shop: shop3, owner: owner3, status: "cancelled" }, // Portion was cancelled
      ]);

      const [so1Id, so2Id] = [order.shopOrders[0]!._id, order.shopOrders[1]!._id];

      // Shop 1 marks outForDelivery -> 0 assignments (Shop 2 is still preparing)
      await request(app)
        .patch(`/api/order/${order._id}/${so1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "outForDelivery" });
      expect(await DeliveryAssignment.countDocuments({ orderId: order._id })).toBe(0);

      // Shop 2 marks outForDelivery -> All required (non-cancelled) portions ready!
      const res2 = await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      expect(res2.status).toBe(200);

      const assignments = await DeliveryAssignment.find({ orderId: order._id });
      expect(assignments.length).toBe(1);
      const combined = assignments[0]!;
      expect(combined.assignmentType).toBe("combined");
      // Only the 2 non-cancelled portions are included in pickups[]
      expect(combined.pickups).toHaveLength(2);
      const pickupShopOrderIds = combined.pickups.map((p) => p.shopOrderId.toString());
      expect(pickupShopOrderIds).toContain(so1Id.toString());
      expect(pickupShopOrderIds).toContain(so2Id.toString());
      expect(pickupShopOrderIds).not.toContain(order.shopOrders[2]!._id.toString());
    });
  });

  // =========================================================================
  // SCENARIO 8: Delivered ShopOrder Handling
  // =========================================================================
  describe("Scenario 8: Delivered ShopOrder Handling", () => {
    it("satisfies barrier when one portion is delivered and excludes the delivered portion from pickups[]", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Early Shop 1", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Later Shop 2", [88.36, 22.56]);

      // Shop 1 was already marked delivered (e.g. legacy direct handover)
      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "delivered" },
        { shop: shop2, owner: owner2, status: "preparing" },
      ]);

      const so2Id = order.shopOrders[1]!._id;

      // Shop 2 advances to outForDelivery
      const res = await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      expect(res.status).toBe(200);

      const assignments = await DeliveryAssignment.find({ orderId: order._id });
      expect(assignments.length).toBe(1);
      const combined = assignments[0]!;
      expect(combined.assignmentType).toBe("combined");
      // pickups[] MUST only contain Shop 2, never Shop 1 (already delivered food must not be picked up)
      expect(combined.pickups).toHaveLength(1);
      expect(combined.pickups[0]!.shopOrderId.toString()).toBe(so2Id.toString());
    });
  });

  // =========================================================================
  // SCENARIO 9: Concurrent Owner Updates
  // =========================================================================
  describe("Scenario 9: Concurrent Owner Updates", () => {
    it("handles simultaneous outForDelivery transitions with HTTP 200 and exactly 1 combined assignment", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Concurrent 1", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Concurrent 2", [88.36, 22.56]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "preparing" },
        { shop: shop2, owner: owner2, status: "preparing" },
      ]);

      const so1Id = order.shopOrders[0]!._id;
      const so2Id = order.shopOrders[1]!._id;

      // Fire simultaneous transitions to outForDelivery via Promise.all
      const [res1, res2] = await Promise.all([
        request(app)
          .patch(`/api/order/${order._id}/${so1Id}/status`)
          .set("Authorization", owner1.authHeader)
          .send({ status: "outForDelivery" }),
        request(app)
          .patch(`/api/order/${order._id}/${so2Id}/status`)
          .set("Authorization", owner2.authHeader)
          .send({ status: "outForDelivery" }),
      ]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);

      // Exactly 1 combined assignment must exist in DB
      const assignments = await DeliveryAssignment.find({ orderId: order._id });
      expect(assignments.length).toBe(1);
      expect(assignments[0]!.assignmentType).toBe("combined");
      expect(assignments[0]!.pickups).toHaveLength(2);
    });
  });

  // =========================================================================
  // SCENARIO 10: Duplicate Assignment Prevention (Code 11000)
  // =========================================================================
  describe("Scenario 10: Duplicate Assignment Prevention (Code 11000)", () => {
    it("idempotently handles Mongo code 11000 for duplicate combined assignment without throwing", async () => {
      const customer = await createTestUser("user");
      const owner = await createTestUser("owner");

      const shop = await createShopFixture(owner.user._id, "Idempotent Cafe", [88.35, 22.55]);
      const order = await createOrderFixture(customer, [
        { shop, owner, status: "outForDelivery" },
      ]);

      const soId = order.shopOrders[0]!._id;

      // First dispatch creates the assignment
      const result1 = await handleOrderDeliveryDispatch(order._id, soId);
      expect(result1.mode).toBe("combined");
      expect(result1.assignmentCreated).toBe(true);

      // Second dispatch for the same order should detect idempotency and return safely
      const result2 = await handleOrderDeliveryDispatch(order._id, soId);
      expect(result2.mode).toBe("combined");
      expect(result2.assignmentCreated).toBe(false);
      expect(result2.assignmentId?.toString()).toBe(result1.assignmentId?.toString());

      // Total count remains 1
      const count = await DeliveryAssignment.countDocuments({ orderId: order._id });
      expect(count).toBe(1);
    });
  });

  // =========================================================================
  // SCENARIO 11: Missing Restaurant Coordinates
  // =========================================================================
  describe("Scenario 11: Missing Restaurant Coordinates", () => {
    it("validates coordinates correctly with isValidGeoLocation", () => {
      expect(isValidGeoLocation({ type: "Point", coordinates: [88.35, 22.55] })).toBe(true);
      expect(isValidGeoLocation({ type: "Point", coordinates: [0, 0] })).toBe(false); // Null Island rejected
      expect(isValidGeoLocation({ type: "Point", coordinates: [200, 22.55] })).toBe(false); // Invalid longitude
      expect(isValidGeoLocation({ type: "Point", coordinates: [88.35, -95] })).toBe(false); // Invalid latitude
      expect(isValidGeoLocation({ type: "Point", coordinates: [NaN, 22.55] })).toBe(false);
      expect(isValidGeoLocation(null)).toBe(false);
      expect(isValidGeoLocation(undefined)).toBe(false);
      expect(isValidGeoLocation({ type: "Polygon" })).toBe(false);
    });

    it("skips invalid coordinates and finds riders near valid shop coordinates", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      // Place rider near Shop 1
      await User.findByIdAndUpdate(rider.user._id, {
        currentLocation: { type: "Point", coordinates: [88.35, 22.55] },
      });

      // Shop 1 has valid coords, Shop 2 has [0, 0] (Null Island)
      const shop1 = await createShopFixture(owner1.user._id, "Valid Shop", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Null Island Shop", [0, 0]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "outForDelivery" },
        { shop: shop2, owner: owner2, status: "outForDelivery" },
      ]);

      const dispatchResult = await handleOrderDeliveryDispatch(
        order._id,
        order.shopOrders[0]!._id,
      );

      expect(dispatchResult.assignmentCreated).toBe(true);
      const assignment = await DeliveryAssignment.findById(dispatchResult.assignmentId);
      expect(assignment).not.toBeNull();
      expect(assignment?.pickups).toHaveLength(2);

      // Rider near valid Shop 1 should be notified
      const notifiedRiderIds = assignment?.broadcastedTo.map((b) => b.deliveryBoy.toString());
      expect(notifiedRiderIds).toContain(rider.user._id.toString());
    });

    it("persists combined assignment without broadcasting when no valid pickup coordinates exist", async () => {
      const customer = await createTestUser("user");
      const owner = await createTestUser("owner");

      // Shop has [0, 0]
      const shop = await createShopFixture(owner.user._id, "No Coord Shop", [0, 0]);

      const order = await createOrderFixture(customer, [
        { shop, owner, status: "outForDelivery" },
      ]);

      const dispatchResult = await handleOrderDeliveryDispatch(
        order._id,
        order.shopOrders[0]!._id,
      );

      expect(dispatchResult.assignmentCreated).toBe(true);
      const assignment = await DeliveryAssignment.findById(dispatchResult.assignmentId);
      expect(assignment).not.toBeNull();
      expect(assignment?.broadcastedTo).toHaveLength(0); // No riders broadcasted
    });
  });

  // =========================================================================
  // SCENARIO 12: Multi-Location Rider Discovery & Capacity
  // =========================================================================
  describe("Scenario 12: Multi-Location Rider Discovery & Capacity", () => {
    it("aggregates riders near multiple shops, deduplicates overlapping riders, and excludes riders with >= 3 active orders", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shopA = await createShopFixture(owner1.user._id, "Shop A", [88.35, 22.55]);
      const shopB = await createShopFixture(owner2.user._id, "Shop B", [88.38, 22.58]);

      // Create Riders:
      // Rider 1: Near Shop A
      const rider1 = await createTestUser("deliveryBoy");
      await User.findByIdAndUpdate(rider1.user._id, {
        currentLocation: { type: "Point", coordinates: [88.351, 22.551] },
      });

      // Rider 2: Near Shop B
      const rider2 = await createTestUser("deliveryBoy");
      await User.findByIdAndUpdate(rider2.user._id, {
        currentLocation: { type: "Point", coordinates: [88.381, 22.581] },
      });

      // Rider 3: Near Shop A, but at capacity (3 active orders)
      const busyRider = await createTestUser("deliveryBoy");
      await User.findByIdAndUpdate(busyRider.user._id, {
        currentLocation: { type: "Point", coordinates: [88.352, 22.552] },
      });

      // Seed 3 active assignments for busyRider
      for (let i = 0; i < 3; i++) {
        await DeliveryAssignment.create({
          orderId: new mongoose.Types.ObjectId(),
          assignmentType: "legacy",
          shopId: shopA._id,
          shopOrderId: new mongoose.Types.ObjectId(),
          assignedTo: busyRider.user._id,
          status: "accepted",
        });
      }

      // Order with Shop A and Shop B
      const order = await createOrderFixture(customer, [
        { shop: shopA, owner: owner1, status: "outForDelivery" },
        { shop: shopB, owner: owner2, status: "outForDelivery" },
      ]);

      const dispatchResult = await handleOrderDeliveryDispatch(
        order._id,
        order.shopOrders[0]!._id,
      );

      expect(dispatchResult.assignmentCreated).toBe(true);
      const assignment = await DeliveryAssignment.findById(dispatchResult.assignmentId);

      const broadcastedIds = assignment?.broadcastedTo.map((b) => b.deliveryBoy.toString());

      // Rider 1 and Rider 2 must be included
      expect(broadcastedIds).toContain(rider1.user._id.toString());
      expect(broadcastedIds).toContain(rider2.user._id.toString());

      // Busy rider (>= 3 active orders) must be EXCLUDED
      expect(broadcastedIds).not.toContain(busyRider.user._id.toString());
    });
  });

  // =========================================================================
  // SCENARIO 13: Broadcast Failure Resilience
  // =========================================================================
  describe("Scenario 13: Broadcast Failure Resilience", () => {
    it("safely retains persisted combined assignment in DB even when Socket.IO emit throws an error", async () => {
      const customer = await createTestUser("user");
      const owner = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      await User.findByIdAndUpdate(rider.user._id, {
        currentLocation: { type: "Point", coordinates: [88.35, 22.55] },
      });

      const shop = await createShopFixture(owner.user._id, "Socket Error Cafe", [88.35, 22.55]);
      const order = await createOrderFixture(customer, [
        { shop, owner, status: "preparing" },
      ]);
      const soId = order.shopOrders[0]!._id;

      // Mock Socket.IO to throw on emit
      const failingIO = {
        to: () => ({
          emit: () => {
            throw new Error("Simulated Socket.IO network disconnect error");
          },
        }),
      } as any;
      setIO(failingIO);

      // Perform update to outForDelivery
      const res = await request(app)
        .patch(`/api/order/${order._id}/${soId}/status`)
        .set("Authorization", owner.authHeader)
        .send({ status: "outForDelivery" });

      // HTTP response must still succeed with 200
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      // Assignment must be safely persisted in MongoDB despite Socket.IO failure
      const assignment = await DeliveryAssignment.findOne({
        orderId: order._id,
        assignmentType: "combined",
      });
      expect(assignment).not.toBeNull();
      expect(assignment?.status).toBe("available");
      expect(assignment?.pickups).toHaveLength(1);

      // Restore normal mock IO for subsequent tests
      const normalIO = {
        to: () => ({
          emit: () => true,
        }),
        emit: () => true,
      } as any;
      setIO(normalIO);
    });
  });

  // =========================================================================
  // SCENARIO 14: Complete API End-to-End Workflow with Customer Checkout & Socket.IO Notification Emission
  // =========================================================================
  describe("Scenario 14: Complete API End-to-End Workflow & Socket.IO Notification Emission", () => {
    it("executes complete API workflow from customer checkout across two restaurants to combined assignment creation with rider discovery and Socket.IO notifications", async () => {
      // 1. Setup Customer, Owners, Shops, and Items
      const customer = await createTestUser("user");
      const ownerA = await createTestUser("owner");
      const ownerB = await createTestUser("owner");

      const shopA = await createShopFixture(ownerA.user._id, "Spice Hub", [88.35, 22.55]);
      const shopB = await createShopFixture(ownerB.user._id, "Noodle Bar", [88.38, 22.58]);

      const itemA = await createItemFixture(shopA._id, "Special Biryani", 200);
      const itemB = await createItemFixture(shopB._id, "Hakka Noodles", 180);

      // 2. Setup Delivery Boys:
      // - Rider 1: near Shop A
      const rider1 = await createTestUser("deliveryBoy");
      await User.findByIdAndUpdate(rider1.user._id, {
        currentLocation: { type: "Point", coordinates: [88.351, 22.551] },
      });

      // - Rider 2: near Shop B
      const rider2 = await createTestUser("deliveryBoy");
      await User.findByIdAndUpdate(rider2.user._id, {
        currentLocation: { type: "Point", coordinates: [88.381, 22.581] },
      });

      // - Rider 3: near Shop A, but at capacity (>= 3 active orders)
      const busyRider = await createTestUser("deliveryBoy");
      await User.findByIdAndUpdate(busyRider.user._id, {
        currentLocation: { type: "Point", coordinates: [88.352, 22.552] },
      });
      for (let i = 0; i < 3; i++) {
        await DeliveryAssignment.create({
          orderId: new mongoose.Types.ObjectId(),
          assignmentType: "legacy",
          shopId: shopA._id,
          shopOrderId: new mongoose.Types.ObjectId(),
          assignedTo: busyRider.user._id,
          status: "accepted",
        });
      }

      // 3. Spy on Socket.IO notifications
      const socketEmissions: Array<{ room: string; event: string; payload: any }> = [];
      const spyIO = {
        to: (room: string) => ({
          emit: (event: string, payload: any) => {
            socketEmissions.push({ room, event, payload });
            return true;
          },
        }),
        emit: (event: string, payload: any) => {
          socketEmissions.push({ room: "global", event, payload });
          return true;
        },
      } as any;
      setIO(spyIO);

      try {
        // 4. Customer submits multi-restaurant checkout via API
        const createOrderRes = await request(app)
          .post("/api/order/createOrder")
          .set("Authorization", customer.authHeader)
          .send({
            cartItems: [
              { itemId: itemA._id.toString(), quantity: 2 },
              { itemId: itemB._id.toString(), quantity: 1 },
            ],
            paymentMethod: "cod",
            deliveryAddress: {
              text: "77 Park Street, Kolkata",
              latitude: 22.56,
              longitude: 88.36,
            },
          });

        expect(createOrderRes.status).toBe(201);
        expect(createOrderRes.body.success).toBe(true);
        const orderId = createOrderRes.body.order._id;
        expect(orderId).toBeDefined();

        const shopOrders = createOrderRes.body.order.shopOrders;
        expect(shopOrders).toHaveLength(2);

        const shopOrderA = shopOrders.find(
          (so: any) => so.shop.toString() === shopA._id.toString(),
        );
        const shopOrderB = shopOrders.find(
          (so: any) => so.shop.toString() === shopB._id.toString(),
        );
        expect(shopOrderA).toBeDefined();
        expect(shopOrderB).toBeDefined();

        // 5. Assert no assignments exist before owner updates
        expect(await DeliveryAssignment.countDocuments({ orderId })).toBe(0);

        // 6. Owner A marks Restaurant A preparing -> outForDelivery
        const prepResA = await request(app)
          .patch(`/api/order/${orderId}/${shopOrderA._id}/status`)
          .set("Authorization", ownerA.authHeader)
          .send({ status: "preparing" });
        expect(prepResA.status).toBe(200);

        const outResA = await request(app)
          .patch(`/api/order/${orderId}/${shopOrderA._id}/status`)
          .set("Authorization", ownerA.authHeader)
          .send({ status: "outForDelivery" });
        expect(outResA.status).toBe(200);

        // Assert that NO combined assignment exists yet (Restaurant B is still placed)
        const assignmentsAfterA = await DeliveryAssignment.find({ orderId });
        expect(assignmentsAfterA).toHaveLength(0);
        expect(socketEmissions.filter((e) => e.event === "new_delivery_request")).toHaveLength(0);

        // 7. Owner B marks Restaurant B preparing -> outForDelivery
        const prepResB = await request(app)
          .patch(`/api/order/${orderId}/${shopOrderB._id}/status`)
          .set("Authorization", ownerB.authHeader)
          .send({ status: "preparing" });
        expect(prepResB.status).toBe(200);

        const outResB = await request(app)
          .patch(`/api/order/${orderId}/${shopOrderB._id}/status`)
          .set("Authorization", ownerB.authHeader)
          .send({ status: "outForDelivery" });
        expect(outResB.status).toBe(200);

        // 8. Assert that EXACTLY ONE combined assignment now exists
        const assignmentsAfterB = await DeliveryAssignment.find({ orderId });
        expect(assignmentsAfterB).toHaveLength(1);

        const assignment = assignmentsAfterB[0]!;

        // 9. Thorough verification of combined assignment document
        expect(assignment.assignmentType).toBe("combined");
        expect(assignment.orderId.toString()).toBe(orderId.toString());
        expect(assignment.status).toBe("available");
        expect(assignment.assignedTo).toBeNull();
        expect(assignment.pickups).toHaveLength(2);

        // Verify shop IDs
        const pickupShopIds = assignment.pickups.map((p) => p.shop.toString());
        expect(pickupShopIds).toContain(shopA._id.toString());
        expect(pickupShopIds).toContain(shopB._id.toString());

        // Verify shopOrderIds
        const pickupShopOrderIds = assignment.pickups.map((p) => p.shopOrderId.toString());
        expect(pickupShopOrderIds).toContain(shopOrderA._id.toString());
        expect(pickupShopOrderIds).toContain(shopOrderB._id.toString());

        // Verify pickup statuses
        expect(assignment.pickups[0]!.status).toBe("pending");
        expect(assignment.pickups[1]!.status).toBe("pending");

        // Verify sequences
        expect(assignment.pickups.map((p) => p.sequence)).toEqual([0, 1]);

        // Verify shop names and items
        const pickupStopA = assignment.pickups.find(
          (p) => p.shop.toString() === shopA._id.toString(),
        )!;
        expect(pickupStopA.shopName).toBe("Spice Hub");
        expect(pickupStopA.items).toBeDefined();
        expect(pickupStopA.items!).toHaveLength(1);
        expect(pickupStopA.items![0]!.name).toBe("Special Biryani");
        expect(pickupStopA.items![0]!.quantity).toBe(2);

        const pickupStopB = assignment.pickups.find(
          (p) => p.shop.toString() === shopB._id.toString(),
        )!;
        expect(pickupStopB.shopName).toBe("Noodle Bar");
        expect(pickupStopB.items).toBeDefined();
        expect(pickupStopB.items!).toHaveLength(1);
        expect(pickupStopB.items![0]!.name).toBe("Hakka Noodles");
        expect(pickupStopB.items![0]!.quantity).toBe(1);

        // 10. Verify multi-location rider discovery & capacity filtering
        const broadcastedRiderIds = assignment.broadcastedTo.map((b) =>
          b.deliveryBoy.toString(),
        );
        expect(broadcastedRiderIds).toContain(rider1.user._id.toString());
        expect(broadcastedRiderIds).toContain(rider2.user._id.toString());
        expect(broadcastedRiderIds).not.toContain(busyRider.user._id.toString());

        // 11. Verify Socket.IO notification emission
        const deliveryEvents = socketEmissions.filter(
          (e) => e.event === "new_delivery_request",
        );
        expect(deliveryEvents.length).toBe(2);

        const notifiedRooms = deliveryEvents.map((e) => e.room);
        expect(notifiedRooms).toContain(rider1.user._id.toString());
        expect(notifiedRooms).toContain(rider2.user._id.toString());
        expect(notifiedRooms).not.toContain(busyRider.user._id.toString());

        for (const evt of deliveryEvents) {
          expect(evt.payload.deliveryAssignmentId.toString()).toBe(assignment._id.toString());
          expect(evt.payload.orderId.toString()).toBe(orderId.toString());
          expect(evt.payload.assignmentType).toBe("combined");
          expect(evt.payload.totalPickups).toBe(2);
          expect(evt.payload.pickups).toHaveLength(2);
          expect(evt.payload.deliveryAddress.text).toBe("77 Park Street, Kolkata");
        }
      } finally {
        // Restore default mock IO
        setIO({
          to: () => ({ emit: () => true }),
          emit: () => true,
        } as any);
      }
    });
  });

  // =========================================================================
  // SCENARIO 15: API-Level State Transition Guard & Re-Dispatch Duplicate Prevention
  // =========================================================================
  describe("Scenario 15: API-Level State Transition Guard & Re-Dispatch Duplicate Prevention", () => {
    it("rejects duplicate outForDelivery transition at API route level and preserves single combined assignment", async () => {
      const customer = await createTestUser("user");
      const owner1 = await createTestUser("owner");
      const owner2 = await createTestUser("owner");

      const shop1 = await createShopFixture(owner1.user._id, "Guard Shop 1", [88.35, 22.55]);
      const shop2 = await createShopFixture(owner2.user._id, "Guard Shop 2", [88.36, 22.56]);

      const order = await createOrderFixture(customer, [
        { shop: shop1, owner: owner1, status: "outForDelivery" },
        { shop: shop2, owner: owner2, status: "preparing" },
      ]);

      const so2Id = order.shopOrders[1]!._id;

      // Advance Shop 2 to outForDelivery -> Creates combined assignment
      const res = await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      expect(res.status).toBe(200);
      expect(await DeliveryAssignment.countDocuments({ orderId: order._id })).toBe(1);

      // Attempt duplicate outForDelivery request via API -> rejected with 400
      const duplicateApiRes = await request(app)
        .patch(`/api/order/${order._id}/${so2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      expect(duplicateApiRes.status).toBe(400);
      expect(duplicateApiRes.body.success).toBe(false);

      // Calling handleOrderDeliveryDispatch directly returns assignmentCreated: false
      const redispatchResult = await handleOrderDeliveryDispatch(order._id, so2Id);
      expect(redispatchResult.mode).toBe("combined");
      expect(redispatchResult.assignmentCreated).toBe(false);

      // Verify still exactly 1 assignment in database
      const count = await DeliveryAssignment.countDocuments({ orderId: order._id });
      expect(count).toBe(1);
    });
  });
});
