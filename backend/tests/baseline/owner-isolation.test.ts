import { describe, it, expect } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";
import { Order } from "../../src/models/order.model.js";

describe("Baseline Test 2: Owner Isolation & Authorization", () => {
  const app = createTestApp();

  it("prevents an owner from updating another owner's shopOrder while allowing updates to their own", async () => {
    // 1. Seed Customer and Two Restaurant Owners
    const customer = await createTestUser("user");
    const owner1 = await createTestUser("owner");
    const owner2 = await createTestUser("owner");

    // 2. Seed Shops for Each Owner
    const shop1 = (await Shop.create({
      name: "Owner 1 Bistro",
      owner: owner1.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "10 Park Street",
      location: { type: "Point", coordinates: [88.35, 22.55] },
      isActive: true,
    })) as any;

    const shop2 = (await Shop.create({
      name: "Owner 2 Cafe",
      owner: owner2.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "20 Park Street",
      location: { type: "Point", coordinates: [88.36, 22.56] },
      isActive: true,
    })) as any;

    const shopOrder1Id = new mongoose.Types.ObjectId();
    const shopOrder2Id = new mongoose.Types.ObjectId();

    // 3. Create Multi-Shop Order Directly with Seeded Portions
    const order = (await Order.create({
      user: customer.user._id,
      shopOrders: [
        {
          _id: shopOrder1Id,
          shop: shop1._id,
          owner: owner1.user._id,
          items: [
            {
              item: new mongoose.Types.ObjectId(),
              name: "Dish 1",
              image: "https://example.com/d1.jpg",
              price: 200,
              quantity: 1,
              subtotal: 200,
            },
          ],
          itemTotal: 200,
          orderStatus: "placed",
        },
        {
          _id: shopOrder2Id,
          shop: shop2._id,
          owner: owner2.user._id,
          items: [
            {
              item: new mongoose.Types.ObjectId(),
              name: "Dish 2",
              image: "https://example.com/d2.jpg",
              price: 300,
              quantity: 1,
              subtotal: 300,
            },
          ],
          itemTotal: 300,
          orderStatus: "placed",
        },
      ],
      deliveryAddress: {
        text: "Kolkata",
        latitude: 22.57,
        longitude: 88.36,
      },
      pricing: {
        itemTotal: 500,
        deliveryFee: 0,
        discount: 0,
        totalAmount: 500,
      },
      orderStatus: "placed",
    })) as any;

    // 4. Test Unauthenticated Request (Missing Token) -> 401 Unauthorized
    const unauthResponse = await request(app)
      .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
      .send({ status: "preparing" });

    expect(unauthResponse.status).toBe(401);

    // 5. Test Owner 1 attempting to update Owner 2's shopOrder -> 403 Forbidden
    const forbiddenResponse = await request(app)
      .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
      .set("Authorization", owner1.authHeader)
      .send({ status: "preparing" });

    expect(forbiddenResponse.status).toBe(403);
    expect(forbiddenResponse.body.success).toBe(false);
    expect(forbiddenResponse.body.message).toBe(
      "You are not authorized to update this shop order",
    );

    // 6. Test Owner 2 updating their own shopOrder -> 200 OK
    const allowedResponse = await request(app)
      .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
      .set("Authorization", owner2.authHeader)
      .send({ status: "preparing" });

    expect(allowedResponse.status).toBe(200);
    expect(allowedResponse.body.success).toBe(true);

    // 7. Verify Database State
    const updatedOrder = (await Order.findById(order._id).lean()) as any;
    expect(updatedOrder).not.toBeNull();

    const updatedShopOrder1 = updatedOrder.shopOrders.find(
      (so: any) => so._id.toString() === shopOrder1Id.toString(),
    );
    const updatedShopOrder2 = updatedOrder.shopOrders.find(
      (so: any) => so._id.toString() === shopOrder2Id.toString(),
    );

    // Owner 1's shopOrder was NOT modified
    expect(updatedShopOrder1.orderStatus).toBe("placed");

    // Owner 2's shopOrder was successfully advanced to preparing
    expect(updatedShopOrder2.orderStatus).toBe("preparing");
  });
});
