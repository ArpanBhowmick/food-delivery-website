import { describe, it, expect } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";
import { Order } from "../../src/models/order.model.js";
import { DeliveryAssignment } from "../../src/models/deliveryAssignment.model.js";

describe("Baseline Test 3: Atomic Assignment Acceptance Concurrency", () => {
  const app = createTestApp();

  it("ensures that simultaneous requests to accept the same assignment result in exactly one HTTP 200 and one HTTP 409", async () => {
    // 1. Seed Customer, Owner, and Two Delivery Boys
    const customer = await createTestUser("user");
    const owner = await createTestUser("owner");
    const rider1 = await createTestUser("deliveryBoy");
    const rider2 = await createTestUser("deliveryBoy");

    // 2. Seed Shop
    const shop = (await Shop.create({
      name: "Highway Express",
      owner: owner.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "100 Bypass",
      location: { type: "Point", coordinates: [88.4, 22.5] },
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
              name: "Burger",
              image: "https://example.com/b.jpg",
              price: 100,
              quantity: 2,
              subtotal: 200,
            },
          ],
          itemTotal: 200,
          orderStatus: "outForDelivery",
        },
      ],
      deliveryAddress: {
        text: "Kolkata",
        latitude: 22.5,
        longitude: 88.4,
      },
      pricing: {
        itemTotal: 200,
        deliveryFee: 40,
        discount: 0,
        totalAmount: 240,
      },
      orderStatus: "outForDelivery",
    })) as any;

    // 4. Seed an Available Delivery Assignment Notified to Both Riders
    const assignment = (await DeliveryAssignment.create({
      orderId: order._id,
      shopId: shop._id,
      shopOrderId: shopOrderId,
      assignedTo: null,
      status: "available",
      broadcastedTo: [
        {
          deliveryBoy: rider1.user._id,
          status: "notified",
          notifiedAt: new Date(),
        },
        {
          deliveryBoy: rider2.user._id,
          status: "notified",
          notifiedAt: new Date(),
        },
      ],
    })) as any;

    // 5. Fire Two Simultaneous Acceptance Requests Using Promise.all
    const [res1, res2] = await Promise.all([
      request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider1.authHeader),
      request(app)
        .patch(`/api/delivery/${assignment._id}/accept`)
        .set("Authorization", rider2.authHeader),
    ]);

    // 6. Verify Exact Status Codes: Exactly One 200 and Exactly One 409
    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const winningRes = res1.status === 200 ? res1 : res2;
    const losingRes = res1.status === 409 ? res1 : res2;
    const winningRiderId =
      res1.status === 200 ? rider1.user._id : rider2.user._id;

    // Verify Winning Response
    expect(winningRes.body.success).toBe(true);
    expect(winningRes.body.message).toBe(
      "Delivery assignment accepted successfully",
    );
    expect(winningRes.body.assignment).toBeDefined();

    // Verify Losing Response
    expect(losingRes.body.success).toBe(false);
    expect(losingRes.body.message).toBe(
      "Delivery assignment is no longer available",
    );

    // 7. Verify In-Database State of the Assignment Document
    const finalAssignment = (await DeliveryAssignment.findById(
      assignment._id,
    ).lean()) as any;
    expect(finalAssignment).not.toBeNull();
    expect(finalAssignment.status).toBe("accepted");
    expect(finalAssignment.assignedTo.toString()).toBe(
      winningRiderId.toString(),
    );

    // Verify broadcastedTo array has exactly one accepted rider
    const acceptedBroadcasts = finalAssignment.broadcastedTo.filter(
      (b: any) => b.status === "accepted",
    );
    expect(acceptedBroadcasts).toHaveLength(1);
    expect(acceptedBroadcasts[0].deliveryBoy.toString()).toBe(
      winningRiderId.toString(),
    );
  });
});
