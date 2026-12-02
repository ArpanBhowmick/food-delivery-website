import { describe, it, expect } from "vitest";
import request from "supertest";
import { createTestApp } from "../helpers/app.helper.js";
import { createTestUser } from "../helpers/auth.helper.js";
import { Shop } from "../../src/models/shop.modal.js";
import { Item } from "../../src/models/item.modal.js";
import { Order } from "../../src/models/order.model.js";

describe("Baseline Test 1: Multi-Restaurant Order Grouping", () => {
  const app = createTestApp();

  it("creates one parent Order with grouped shopOrders, shared pricing, and shared address when checkout contains items from multiple shops", async () => {
    // 1. Seed Customer User
    const customer = await createTestUser("user");

    // 2. Seed Two Distinct Restaurant Owners
    const owner1 = await createTestUser("owner");
    const owner2 = await createTestUser("owner");

    // 3. Seed Two Distinct Shops
    const shop1 = (await Shop.create({
      name: "Tandoori Palace",
      owner: owner1.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "12 Park Street",
      location: {
        type: "Point",
        coordinates: [88.35, 22.55],
      },
      isActive: true,
    })) as any;

    const shop2 = (await Shop.create({
      name: "Dragon Wok",
      owner: owner2.user._id,
      city: "Kolkata",
      state: "West Bengal",
      address: "44 Chowringhee Road",
      location: {
        type: "Point",
        coordinates: [88.36, 22.56],
      },
      isActive: true,
    })) as any;

    // 4. Seed Items for Each Shop
    const item1 = (await Item.create({
      name: "Paneer Tikka",
      description: "Spicy grilled paneer",
      image: {
        url: "https://example.com/paneer.jpg",
        publicId: "items/paneer",
      },
      shop: shop1._id,
      category: "Snacks",
      price: 150,
      foodType: "veg",
      isAvailable: true,
    })) as any;

    const item2 = (await Item.create({
      name: "Chilli Chicken",
      description: "Crispy fried chicken in chilli sauce",
      image: {
        url: "https://example.com/chicken.jpg",
        publicId: "items/chicken",
      },
      shop: shop2._id,
      category: "Chinese",
      price: 250,
      foodType: "non-veg",
      isAvailable: true,
    })) as any;

    // 5. Submit Multi-Restaurant Checkout Request
    const response = await request(app)
      .post("/api/order/createOrder")
      .set("Authorization", customer.authHeader)
      .send({
        cartItems: [
          { itemId: item1._id.toString(), quantity: 2 }, // subtotal: 300
          { itemId: item2._id.toString(), quantity: 1 }, // subtotal: 250
        ],
        paymentMethod: "cod",
        deliveryAddress: {
          text: "Sector V, Salt Lake, Kolkata",
          latitude: 22.58,
          longitude: 88.42,
        },
      });

    // 6. Assert API Response
    expect(response.status).toBe(201);
    expect(response.body.success).toBe(true);
    expect(response.body.order).toBeDefined();

    const orderId = response.body.order._id;

    // 7. Verify In-Database State of the Parent Order
    const savedOrder = (await Order.findById(orderId).lean()) as any;
    expect(savedOrder).not.toBeNull();

    // Verify exactly one parent order document exists
    const totalOrdersCount = await Order.countDocuments();
    expect(totalOrdersCount).toBe(1);

    // Verify parent-level customer and initial status
    expect(savedOrder.user.toString()).toBe(customer.user._id.toString());
    expect(savedOrder.orderStatus).toBe("placed");

    // Verify shared delivery address
    expect(savedOrder.deliveryAddress).toEqual({
      text: "Sector V, Salt Lake, Kolkata",
      latitude: 22.58,
      longitude: 88.42,
    });

    // Verify shared parent pricing (itemTotal: 300 + 250 = 550, deliveryFee: 0 since total >= 500)
    expect(savedOrder.pricing).toEqual({
      itemTotal: 550,
      deliveryFee: 0,
      discount: 0,
      totalAmount: 550,
    });

    // Verify grouped shopOrders: exactly 2 shop portions under the parent
    expect(savedOrder.shopOrders).toHaveLength(2);

    const shop1Order = savedOrder.shopOrders.find(
      (so: any) => so.shop.toString() === shop1._id.toString(),
    );
    const shop2Order = savedOrder.shopOrders.find(
      (so: any) => so.shop.toString() === shop2._id.toString(),
    );

    expect(shop1Order).toBeDefined();
    expect(shop1Order.owner.toString()).toBe(owner1.user._id.toString());
    expect(shop1Order.orderStatus).toBe("placed");
    expect(shop1Order.itemTotal).toBe(300);
    expect(shop1Order.items).toHaveLength(1);
    expect(shop1Order.items[0].item.toString()).toBe(item1._id.toString());
    expect(shop1Order.items[0].name).toBe("Paneer Tikka");
    expect(shop1Order.items[0].price).toBe(150);
    expect(shop1Order.items[0].quantity).toBe(2);
    expect(shop1Order.items[0].subtotal).toBe(300);

    expect(shop2Order).toBeDefined();
    expect(shop2Order.owner.toString()).toBe(owner2.user._id.toString());
    expect(shop2Order.orderStatus).toBe("placed");
    expect(shop2Order.itemTotal).toBe(250);
    expect(shop2Order.items).toHaveLength(1);
    expect(shop2Order.items[0].item.toString()).toBe(item2._id.toString());
    expect(shop2Order.items[0].name).toBe("Chilli Chicken");
    expect(shop2Order.items[0].price).toBe(250);
    expect(shop2Order.items[0].quantity).toBe(1);
    expect(shop2Order.items[0].subtotal).toBe(250);
  });
});
