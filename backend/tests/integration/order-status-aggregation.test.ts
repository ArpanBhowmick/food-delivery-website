import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";
import { Order } from "../../src/models/order.model.js";

describe("Integration Tests: Parent Order Status Aggregation & Concurrency", () => {
  const app = createTestApp();

  const setupOrderFixture = async () => {
    const customer = await createTestUser("user");
    const owner1 = await createTestUser("owner");
    const owner2 = await createTestUser("owner");

    const shop1 = (await Shop.create({
      name: "Tandoori Palace",
      owner: owner1.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "12 Park Street",
      location: { type: "Point", coordinates: [88.35, 22.55] },
      isActive: true,
    })) as any;

    const shop2 = (await Shop.create({
      name: "Dragon Wok",
      owner: owner2.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "44 Chowringhee Road",
      location: { type: "Point", coordinates: [88.36, 22.56] },
      isActive: true,
    })) as any;

    const shopOrder1Id = new mongoose.Types.ObjectId();
    const shopOrder2Id = new mongoose.Types.ObjectId();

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

    return {
      customer,
      owner1,
      owner2,
      shop1,
      shop2,
      shopOrder1Id,
      shopOrder2Id,
      order,
    };
  };

  describe("Lifecycle Status Progression & Regression Prevention", () => {
    it("correctly aggregates parent status as owners advance preparation and does not regress to placed", async () => {
      const { owner1, owner2, shopOrder1Id, shopOrder2Id, order } =
        await setupOrderFixture();

      // Initial state: parent is placed
      expect(order.orderStatus).toBe("placed");

      // 1. Owner 1 advances shop 1: placed -> preparing
      const res1 = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      expect(res1.status).toBe(200);
      expect(res1.body.success).toBe(true);
      expect(res1.body.shopOrder._id.toString()).toBe(shopOrder1Id.toString());
      expect(res1.body.shopOrder.orderStatus).toBe("preparing");

      // Verify DB: parent order MUST be 'preparing', NOT reverted to 'placed'
      const afterFirstUpdate = (await Order.findById(order._id).lean()) as any;
      expect(afterFirstUpdate.orderStatus).toBe("preparing");

      // 2. Owner 2 advances shop 2: placed -> preparing
      const res2 = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "preparing" });

      expect(res2.status).toBe(200);
      expect(res2.body.success).toBe(true);

      const afterSecondUpdate = (await Order.findById(order._id).lean()) as any;
      expect(afterSecondUpdate.orderStatus).toBe("preparing");

      // 3. Owner 1 advances shop 1: preparing -> outForDelivery
      const res3 = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "outForDelivery" });

      expect(res3.status).toBe(200);
      expect(res3.body.success).toBe(true);

      // Verify DB: parent order MUST remain 'preparing' because shop 2 is still preparing
      const afterThirdUpdate = (await Order.findById(order._id).lean()) as any;
      expect(afterThirdUpdate.orderStatus).toBe("preparing");

      // 4. Owner 2 advances shop 2: preparing -> outForDelivery
      const res4 = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "outForDelivery" });

      expect(res4.status).toBe(200);
      expect(res4.body.success).toBe(true);

      // Verify DB: parent order MUST now advance to 'outForDelivery' because ALL shops are ready
      const afterFourthUpdate = (await Order.findById(order._id).lean()) as any;
      expect(afterFourthUpdate.orderStatus).toBe("outForDelivery");
    });
  });

  describe("Owner Authorization & Privacy Enforcement", () => {
    it("rejects when owner attempts to update another owner's shopOrder", async () => {
      const { owner1, shopOrder2Id, order } = await setupOrderFixture();

      const response = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      expect(response.status).toBe(403);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toBe(
        "You are not authorized to update this shop order",
      );
    });

    it("does not expose other owners' private shop-order data in response", async () => {
      const { owner1, shopOrder1Id, shopOrder2Id, order } =
        await setupOrderFixture();

      const response = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      expect(response.status).toBe(200);
      // Response must only return the authenticated owner's sub-order
      expect(response.body.shopOrder).toBeDefined();
      expect(response.body.shopOrder._id.toString()).toBe(shopOrder1Id.toString());
      expect(response.body.order).toBeUndefined(); // Complete order document must not be exposed
      expect(JSON.stringify(response.body)).not.toContain(shopOrder2Id.toString());
    });
  });

  describe("Terminal Status Restrictions & Transition Validation", () => {
    it("rejects status updates on an order that is already delivered", async () => {
      const { owner1, shopOrder1Id, order } = await setupOrderFixture();

      // Set parent order to delivered
      await Order.findByIdAndUpdate(order._id, { orderStatus: "delivered" });

      const response = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toContain("delivered");
    });

    it("rejects status updates on an order that is already cancelled", async () => {
      const { owner1, shopOrder1Id, order } = await setupOrderFixture();

      // Set parent order to cancelled
      await Order.findByIdAndUpdate(order._id, { orderStatus: "cancelled" });

      const response = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toContain("cancelled");
    });

    it("rejects status updates on a shop order that is already delivered", async () => {
      const { owner1, shopOrder1Id, order } = await setupOrderFixture();

      // Set specific shop order to delivered
      await Order.updateOne(
        { _id: order._id, "shopOrders._id": shopOrder1Id },
        { $set: { "shopOrders.$.orderStatus": "delivered" } },
      );

      const response = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toContain("delivered");
    });

    it("rejects invalid non-sequential status transitions (placed -> outForDelivery)", async () => {
      const { owner1, shopOrder1Id, order } = await setupOrderFixture();

      // Attempt to skip preparing directly to outForDelivery
      const response = await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "outForDelivery" });

      expect(response.status).toBe(400);
      expect(response.body.success).toBe(false);
      expect(response.body.message).toBe(
        "Order status must follow placed, preparing, and outForDelivery",
      );
    });
  });

  describe("Concurrency & CAS Protection", () => {
    it("handles simultaneous overlapping updates from two owners without losing either update", async () => {
      const { owner1, owner2, shopOrder1Id, shopOrder2Id, order } =
        await setupOrderFixture();

      // Launch genuinely overlapping HTTP requests concurrently using Promise.all
      const [res1, res2] = await Promise.all([
        request(app)
          .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
          .set("Authorization", owner1.authHeader)
          .send({ status: "preparing" }),
        request(app)
          .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
          .set("Authorization", owner2.authHeader)
          .send({ status: "preparing" }),
      ]);

      // Both requests must complete successfully with HTTP 200
      expect(res1.status).toBe(200);
      expect(res1.body.success).toBe(true);

      expect(res2.status).toBe(200);
      expect(res2.body.success).toBe(true);

      // Verify the final database state:
      const updatedOrder = (await Order.findById(order._id).lean()) as any;
      expect(updatedOrder).not.toBeNull();

      const so1 = updatedOrder.shopOrders.find(
        (so: any) => so._id.toString() === shopOrder1Id.toString(),
      );
      const so2 = updatedOrder.shopOrders.find(
        (so: any) => so._id.toString() === shopOrder2Id.toString(),
      );

      // CRITICAL ASSERTION: Neither owner's update was lost
      expect(so1.orderStatus).toBe("preparing");
      expect(so2.orderStatus).toBe("preparing");

      // CRITICAL ASSERTION: The parent order correctly reflects 'preparing'
      expect(updatedOrder.orderStatus).toBe("preparing");

      // __v must reflect both updates took place
      expect(updatedOrder.__v).toBe(2);
    });

    it("correctly resolves parent status to outForDelivery when both owners advance to outForDelivery concurrently", async () => {
      const { owner1, owner2, shopOrder1Id, shopOrder2Id, order } =
        await setupOrderFixture();

      // First advance both to preparing sequentially
      await request(app)
        .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
        .set("Authorization", owner1.authHeader)
        .send({ status: "preparing" });

      await request(app)
        .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
        .set("Authorization", owner2.authHeader)
        .send({ status: "preparing" });

      // Now launch simultaneous transitions to outForDelivery concurrently
      const [res1, res2] = await Promise.all([
        request(app)
          .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
          .set("Authorization", owner1.authHeader)
          .send({ status: "outForDelivery" }),
        request(app)
          .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
          .set("Authorization", owner2.authHeader)
          .send({ status: "outForDelivery" }),
      ]);

      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);

      const finalOrder = (await Order.findById(order._id).lean()) as any;
      const so1 = finalOrder.shopOrders.find(
        (so: any) => so._id.toString() === shopOrder1Id.toString(),
      );
      const so2 = finalOrder.shopOrders.find(
        (so: any) => so._id.toString() === shopOrder2Id.toString(),
      );

      expect(so1.orderStatus).toBe("outForDelivery");
      expect(so2.orderStatus).toBe("outForDelivery");

      // Parent order status MUST be 'outForDelivery' because both active portions are ready
      expect(finalOrder.orderStatus).toBe("outForDelivery");
    });

    it("deterministically exercises the CAS retry loop upon stale-version conflict and preserves all updates", async () => {
      const { owner1, owner2, shopOrder1Id, shopOrder2Id, order } =
        await setupOrderFixture();

      // Track all CAS attempts to verify exact attempt progression and stale collision
      const casAttempts: Array<{
        targetShopOrder: string;
        filterVersion: number;
        succeeded: boolean;
      }> = [];

      let signalOwner2Ready: () => void = () => {};
      const owner2ReadyPromise = new Promise<void>((resolve) => {
        signalOwner2Ready = resolve;
      });

      let releaseOwner2: () => void = () => {};
      const owner2ProceedPromise = new Promise<void>((resolve) => {
        releaseOwner2 = resolve;
      });

      const originalFindOneAndUpdate = Order.findOneAndUpdate;

      const spy = vi
        .spyOn(Order, "findOneAndUpdate")
        .mockImplementation((async function (this: any, ...args: any[]) {
          const filter = args[0] as any;
          const targetShop =
            filter?.shopOrders?.$elemMatch?._id?.toString() ?? "";
          const filterVersion = filter?.__v;

          // If Owner 2 is attempting CAS with __v === 0 (its initial attempt after reading candidateOrder)
          if (targetShop === shopOrder2Id.toString() && filterVersion === 0) {
            // Signal that Owner 2 has read version 0 and is paused right at the CAS execution boundary
            signalOwner2Ready();
            // Wait until Owner 1 has completed its CAS update and bumped the DB version
            await owner2ProceedPromise;
          }

          // Execute real MongoDB query
          const result = await originalFindOneAndUpdate.apply(this, args as any);

          casAttempts.push({
            targetShopOrder: targetShop,
            filterVersion,
            succeeded: result !== null,
          });

          return result;
        }) as any);

      try {
        // 1. Dispatch Owner 2 request. We wrap in an immediately invoked async function so Supertest
        // immediately initiates the HTTP request and enters updateOrderStatus.
        const owner2Promise = (async () => {
          return await request(app)
            .patch(`/api/order/${order._id}/${shopOrder2Id}/status`)
            .set("Authorization", owner2.authHeader)
            .send({ status: "preparing" });
        })();

        // 2. Wait until Owner 2 has definitely fetched the parent order at __v: 0 and is at CAS.
        await owner2ReadyPromise;

        // 3. Dispatch Owner 1 request to full completion.
        // It reads parent order at __v: 0 (since Owner 2 has not modified the database).
        // It successfully executes CAS with __v: 0, updating shopOrder 1 and bumping __v to 1.
        const res1 = await request(app)
          .patch(`/api/order/${order._id}/${shopOrder1Id}/status`)
          .set("Authorization", owner1.authHeader)
          .send({ status: "preparing" });

        expect(res1.status).toBe(200);
        expect(res1.body.success).toBe(true);

        // 4. Release Owner 2 to proceed with its first CAS attempt using stale __v: 0.
        // In MongoDB __v is now 1, so this first attempt finds 0 documents and returns null.
        // The retry loop in order.controller catches !casResult, loops to attempt 1,
        // reloads the parent order (now at __v: 1), and successfully executes CAS with __v: 1.
        releaseOwner2();

        const res2 = await owner2Promise;
        expect(res2.status).toBe(200);
        expect(res2.body.success).toBe(true);

        // 5. Verify the CAS attempts prove the retry was genuinely triggered and succeeded:
        expect(casAttempts).toHaveLength(3);

        // Attempt by Owner 1 (succeeded with __v: 0 -> bumped DB to 1)
        const owner1InitialAttempt = casAttempts.find(
          (a) => a.targetShopOrder === shopOrder1Id.toString(),
        );
        expect(owner1InitialAttempt).toBeDefined();
        expect(owner1InitialAttempt?.filterVersion).toBe(0);
        expect(owner1InitialAttempt?.succeeded).toBe(true);

        // Initial attempt by Owner 2 (failed with stale __v: 0)
        const owner2InitialAttempt = casAttempts.find(
          (a) =>
            a.targetShopOrder === shopOrder2Id.toString() &&
            a.filterVersion === 0,
        );
        expect(owner2InitialAttempt).toBeDefined();
        expect(owner2InitialAttempt?.succeeded).toBe(false);

        // Retry attempt by Owner 2 (succeeded with reloaded __v: 1 -> bumped DB to 2)
        const owner2RetryAttempt = casAttempts.find(
          (a) =>
            a.targetShopOrder === shopOrder2Id.toString() &&
            a.filterVersion === 1,
        );
        expect(owner2RetryAttempt).toBeDefined();
        expect(owner2RetryAttempt?.succeeded).toBe(true);

        // 6. Verify final database state: both updates preserved, parent status aggregated
        const updatedOrder = (await Order.findById(order._id).lean()) as any;
        expect(updatedOrder).not.toBeNull();
        expect(updatedOrder.__v).toBe(2);

        const so1 = updatedOrder.shopOrders.find(
          (so: any) => so._id.toString() === shopOrder1Id.toString(),
        );
        const so2 = updatedOrder.shopOrders.find(
          (so: any) => so._id.toString() === shopOrder2Id.toString(),
        );

        expect(so1.orderStatus).toBe("preparing");
        expect(so2.orderStatus).toBe("preparing");
        expect(updatedOrder.orderStatus).toBe("preparing");
      } finally {
        spy.mockRestore();
      }
    });
  });
});
