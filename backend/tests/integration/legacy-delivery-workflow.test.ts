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
import { DeliveryAssignment } from "../../src/models/deliveryAssignment.model.js";

describe("Integration Tests: Legacy Delivery Workflow & Legacy Endpoint Isolation", () => {
  const app = createTestApp();

  beforeEach(async () => {
    await DeliveryAssignment.deleteMany({});
    await Order.deleteMany({});
    await Shop.deleteMany({});
  });

  describe("Complete Legacy Delivery Lifecycle", () => {
    it("successfully navigates accept -> verify pickup -> confirm pickup -> request OTP -> verify OTP", async () => {
      // 1. Seed customer, owner, rider
      const customer = await createTestUser("user");
      const owner = await createTestUser("owner");
      const rider = await createTestUser("deliveryBoy");

      // 2. Seed Shop
      const shop = (await Shop.create({
        name: "Legacy Tandoor",
        owner: owner.user._id,
        city: "Kolkata",
        state: "West Bengal",
        address: "77 Park Street",
        location: { type: "Point", coordinates: [88.35, 22.55] },
        isActive: true,
      })) as any;

      const shopOrderId = new mongoose.Types.ObjectId();

      // 3. Seed Order
      const order = (await Order.create({
        user: customer.user._id,
        shopOrders: [
          {
            _id: shopOrderId,
            shop: shop._id,
            owner: owner.user._id,
            items: [
              {
                item: new mongoose.Types.ObjectId(),
                name: "Biryani",
                image: "https://example.com/biryani.jpg",
                price: 250,
                quantity: 1,
                subtotal: 250,
              },
            ],
            itemTotal: 250,
            orderStatus: "outForDelivery",
          },
        ],
        deliveryAddress: {
          text: "123 Green Way, Kolkata",
          latitude: 22.56,
          longitude: 88.36,
        },
        pricing: {
          itemTotal: 250,
          deliveryFee: 40,
          discount: 0,
          totalAmount: 290,
        },
        orderStatus: "outForDelivery",
      })) as any;

      // 4. Seed available legacy assignment
      const assignment = (await DeliveryAssignment.create({
        orderId: order._id,
        shopId: shop._id,
        shopOrderId: shopOrderId,
        assignmentType: "legacy",
        status: "available",
        assignedTo: null,
        broadcastedTo: [
          {
            deliveryBoy: rider.user._id,
            status: "notified",
            notifiedAt: new Date(),
          },
        ],
      })) as any;

      // 5. Rider accepts assignment
      const acceptRes = await request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider.authHeader);

      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.success).toBe(true);
      expect(acceptRes.body.assignment.status).toBe("accepted");
      expect(acceptRes.body.assignment.pickupCode).toBeDefined();

      const pickupCode = acceptRes.body.assignment.pickupCode;

      // 6. Owner verifies pickup code
      const verifyPickupRes = await request(app)
        .post(`/api/delivery/verifyPickupCode`)
        .set("Authorization", owner.authHeader)
        .send({ pickupCode });

      expect(verifyPickupRes.status).toBe(200);
      expect(verifyPickupRes.body.success).toBe(true);
      expect(verifyPickupRes.body.assignment.deliveryAssignmentId).toBe(
        assignment._id.toString(),
      );

      // 7. Owner confirms pickup
      const confirmPickupRes = await request(app)
        .patch(`/api/delivery/${assignment._id}/confirmPickup`)
        .set("Authorization", owner.authHeader);

      expect(confirmPickupRes.status).toBe(200);
      expect(confirmPickupRes.body.success).toBe(true);
      expect(confirmPickupRes.body.assignment.status).toBe("pickedUp");

      // 8. Rider requests delivery OTP
      const requestOtpRes = await request(app)
        .post(`/api/delivery/${assignment._id}/requestDeliveryOtp`)
        .set("Authorization", rider.authHeader);

      expect(requestOtpRes.status).toBe(200);
      expect(requestOtpRes.body.success).toBe(true);

      // Fetch generated OTP from DB for verification
      const updatedAssignment = (await DeliveryAssignment.findById(
        assignment._id,
      ).lean()) as any;
      expect(updatedAssignment.deliveryOtp).toBeDefined();
      const deliveryOtp = updatedAssignment.deliveryOtp;

      // 9. Rider verifies delivery OTP
      const verifyOtpRes = await request(app)
        .patch(`/api/delivery/${assignment._id}/verifyDeliveryOtp`)
        .set("Authorization", rider.authHeader)
        .send({ deliveryOtp });

      expect(verifyOtpRes.status).toBe(200);
      expect(verifyOtpRes.body.success).toBe(true);
      expect(verifyOtpRes.body.assignment.status).toBe("delivered");

      // 10. Verify order status has progressed to delivered in database
      const finalOrder = (await Order.findById(order._id).lean()) as any;
      expect(finalOrder.orderStatus).toBe("delivered");
      expect(finalOrder.shopOrders[0].orderStatus).toBe("delivered");
    });
  });

  describe("Shop Deactivation Guard for Active Legacy Assignments", () => {
    it("blocks shop deletion when an active legacy delivery assignment exists and deactivates when delivered", async () => {
      const owner = await createTestUser("owner");
      const customer = await createTestUser("user");

      const shop = (await Shop.create({
        name: "Guarded Legacy Shop",
        owner: owner.user._id,
        city: "Kolkata",
        state: "West Bengal",
        address: "50 Park Circus",
        location: { type: "Point", coordinates: [88.37, 22.54] },
        isActive: true,
      })) as any;

      const orderId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      // Create active legacy assignment (accepted)
      const legacyAssignment = (await DeliveryAssignment.create({
        orderId,
        shopId: shop._id,
        shopOrderId,
        assignmentType: "legacy",
        status: "accepted",
      })) as any;

      // Attempt deletion while assignment is open -> 409 Conflict
      const blockedRes = await request(app)
        .delete(`/api/shop/${shop._id}`)
        .set("Authorization", owner.authHeader);

      expect(blockedRes.status).toBe(409);
      expect(blockedRes.body.success).toBe(false);
      expect(blockedRes.body.message).toBe(
        "Shop has unresolved delivery assignments and cannot be deleted or deactivated",
      );

      // Complete the legacy assignment
      legacyAssignment.status = "delivered";
      legacyAssignment.deliveredAt = new Date();
      await legacyAssignment.save();

      // Attempt deletion after resolution -> 200 Deactivated (history preserved)
      const deactivatedRes = await request(app)
        .delete(`/api/shop/${shop._id}`)
        .set("Authorization", owner.authHeader);

      expect(deactivatedRes.status).toBe(200);
      expect(deactivatedRes.body.success).toBe(true);
      expect(deactivatedRes.body.action).toBe("deactivated");

      const updatedShop = (await Shop.findById(shop._id).lean()) as any;
      expect(updatedShop.isActive).toBe(false);
    });
  });

  describe("Rider Endpoints Compatibility with Combined Assignments", () => {
    it("ensures availableAssignments and activeAssignments endpoints safely support combined assignments without runtime errors", async () => {
      const rider = await createTestUser("deliveryBoy");
      const customer = await createTestUser("user");
      const owner = await createTestUser("owner");

      const shop = (await Shop.create({
        name: "Combo Cafe",
        owner: owner.user._id,
        city: "Kolkata",
        state: "West Bengal",
        address: "1 Lake Road",
        location: { type: "Point", coordinates: [88.35, 22.52] },
        isActive: true,
      })) as any;

      const orderId = new mongoose.Types.ObjectId();
      const shopOrderId = new mongoose.Types.ObjectId();

      // Create a combined assignment notified to rider
      await DeliveryAssignment.create({
        orderId,
        assignmentType: "combined",
        status: "available",
        broadcastedTo: [
          {
            deliveryBoy: rider.user._id,
            status: "notified",
            notifiedAt: new Date(),
          },
        ],
        pickups: [
          {
            shop: shop._id,
            shopOrderId,
            status: "pending",
          },
        ],
      });

      // GET /api/delivery/availableAssignments should return 200 with the combined assignment
      const availableRes = await request(app)
        .get("/api/delivery/availableAssignments")
        .set("Authorization", rider.authHeader);

      expect(availableRes.status).toBe(200);
      expect(availableRes.body.success).toBe(true);
      expect(availableRes.body.assignments).toHaveLength(1);
      expect(availableRes.body.assignments[0].assignmentType).toBe("combined");

      // Create an active combined assignment assigned to rider
      await DeliveryAssignment.create({
        orderId: new mongoose.Types.ObjectId(),
        assignmentType: "combined",
        status: "accepted",
        assignedTo: rider.user._id,
        pickups: [
          {
            shop: shop._id,
            shopOrderId: new mongoose.Types.ObjectId(),
            status: "pending",
          },
        ],
      });

      // GET /api/delivery/activeAssignments should return 200 with the active combined assignment
      const activeRes = await request(app)
        .get("/api/delivery/activeAssignments")
        .set("Authorization", rider.authHeader);

      expect(activeRes.status).toBe(200);
      expect(activeRes.body.success).toBe(true);
      expect(activeRes.body.assignments).toHaveLength(1);
      expect(activeRes.body.assignments[0].assignmentType).toBe("combined");
    });
  });
});
