import { describe, it, expect } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";
import { DeliveryAssignment } from "../../src/models/deliveryAssignment.model.js";

describe("Integration Tests: Shop Deletion / Deactivation Delivery Guard", () => {
  const app = createTestApp();

  it("blocks deactivation/deletion of a shop when it is part of an active combined delivery assignment", async () => {
    const owner = await createTestUser("owner");

    const shop = (await Shop.create({
      name: "Tandoori Nights",
      owner: owner.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "12 Park St",
      location: { type: "Point", coordinates: [88.35, 22.55] },
      isActive: true,
    })) as any;

    const dummyOrderId = new mongoose.Types.ObjectId();
    const dummyShopOrderId = new mongoose.Types.ObjectId();

    // Create an active combined assignment containing this shop
    await DeliveryAssignment.create({
      orderId: dummyOrderId,
      assignmentType: "combined",
      status: "collecting",
      pickups: [
        {
          shop: shop._id,
          shopOrderId: dummyShopOrderId,
          status: "pending",
        },
      ],
    });

    const res = await request(app)
      .delete(`/api/shop/${shop._id}`)
      .set("Authorization", owner.authHeader);

    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe(
      "Shop has unresolved delivery assignments and cannot be deleted or deactivated",
    );
  });

  it("successfully deactivates a shop with resolved combined assignment history without deleting it", async () => {
    const owner = await createTestUser("owner");

    const shop = (await Shop.create({
      name: "Royal Sweets",
      owner: owner.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "50 Central Ave",
      location: { type: "Point", coordinates: [88.36, 22.56] },
      isActive: true,
    })) as any;

    const dummyOrderId = new mongoose.Types.ObjectId();
    const dummyShopOrderId = new mongoose.Types.ObjectId();

    // Create a delivered (resolved) combined assignment
    await DeliveryAssignment.create({
      orderId: dummyOrderId,
      assignmentType: "combined",
      status: "delivered",
      deliveredAt: new Date(),
      pickups: [
        {
          shop: shop._id,
          shopOrderId: dummyShopOrderId,
          status: "pickedUp",
        },
      ],
    });

    const res = await request(app)
      .delete(`/api/shop/${shop._id}`)
      .set("Authorization", owner.authHeader);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.action).toBe("deactivated");

    const updatedShop = (await Shop.findById(shop._id).lean()) as any;
    expect(updatedShop).not.toBeNull();
    expect(updatedShop.isActive).toBe(false);
  });
});
