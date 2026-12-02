import mongoose from "mongoose";
import type { Response } from "express";
import { Item } from "../models/item.modal.js";
import { Order } from "../models/order.model.js";
import { Shop } from "../models/shop.modal.js";
import { User } from "../models/user.model.js";
import type { AuthRequest } from "../types/types.js";
import { handleOrderDeliveryDispatch } from "../services/deliveryAssignment.service.js";
import { createRazorpayOrder, createRazorpayQr, getRazorpayKeyId } from "../services/razorpay.service.js";
import { Payment } from "../models/payment.model.js";
import {
  calculateParentOrderStatus,
  isTerminalOrderStatus,
} from "../util/orderStatus.util.js";

// Defines the expected shape of cart items.
interface CartItemInput {
  itemId: string;
  quantity: number;
}

// Defines the accepted order request fields.
interface CreateOrderRequest {
  cartItems?: unknown;
  paymentMethod?: "cod" | "qr" | "upi";
  deliveryAddress?: unknown;
}

// Defines the owner-controlled status flow.
type OwnerOrderStatus = "placed" | "preparing" | "outForDelivery";

// Checks whether a value is a non-null object.
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

export const createOrder = async (req: AuthRequest, res: Response) => {
  try {
    // Read order details from the request body.
    const { cartItems, paymentMethod, deliveryAddress } =
      req.body as CreateOrderRequest;

    // Require an authenticated user.
    if (!req.userId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Require at least one cart item.
    if (!Array.isArray(cartItems) || cartItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Cart items are required",
      });
    }

    // Only COD is currently supported.
    if (
      paymentMethod !== "cod" &&
      paymentMethod !== "qr" &&
      paymentMethod !== "upi"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid payment method",
      });
    }

    // Validate the delivery address and coordinates.
    if (!isObject(deliveryAddress)) {
      return res.status(400).json({
        success: false,
        message: "Delivery address is required",
      });
    }

    const addressText = deliveryAddress.text;
    const latitude = deliveryAddress.latitude;
    const longitude = deliveryAddress.longitude;

    if (
      typeof addressText !== "string" ||
      !addressText.trim() ||
      typeof latitude !== "number" ||
      !Number.isFinite(latitude) ||
      typeof longitude !== "number" ||
      !Number.isFinite(longitude)
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid delivery address and location are required",
      });
    }

    // Validate and normalize each requested cart item.
    const requestedCartItems: CartItemInput[] = [];
    const itemIds = new Set<string>();

    for (const cartItem of cartItems) {
      if (!isObject(cartItem)) {
        return res.status(400).json({
          success: false,
          message: "Each cart item must include an item id and quantity",
        });
      }

      const itemId = cartItem.itemId;
      const quantity = cartItem.quantity;

      if (
        typeof itemId !== "string" ||
        !mongoose.Types.ObjectId.isValid(itemId) ||
        typeof quantity !== "number" ||
        !Number.isInteger(quantity) ||
        quantity < 1
      ) {
        return res.status(400).json({
          success: false,
          message: "Each cart item must have a valid item id and quantity",
        });
      }

      if (itemIds.has(itemId)) {
        return res.status(400).json({
          success: false,
          message: "Duplicate items are not allowed in the cart",
        });
      }

      itemIds.add(itemId);
      requestedCartItems.push({ itemId, quantity });
    }

    // Confirm that the user placing the order exists.
    const user = await User.findById(req.userId);

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Load all requested items in one query.
    const items = await Item.find({
      _id: { $in: [...itemIds] },
    });
    const itemById = new Map(items.map((item) => [item._id.toString(), item]));

    // Ensure every item exists and is available.
    for (const requestedItem of requestedCartItems) {
      const item = itemById.get(requestedItem.itemId);

      if (!item) {
        return res.status(404).json({
          success: false,
          message: `Item not found: ${requestedItem.itemId}`,
        });
      }

      if (!item.isAvailable) {
        return res.status(400).json({
          success: false,
          message: `${item.name} is currently unavailable`,
        });
      }
    }

    // Confirm that all item shops still exist and are accepting orders.
    const shopIds = [...new Set(items.map((item) => item.shop.toString()))];
    const shops = await Shop.find({
      _id: { $in: shopIds },
    }).select("_id owner isActive");

    const shopById = new Map(shops.map((shop) => [shop._id.toString(), shop]));

    for (const shopId of shopIds) {
      const shop = shopById.get(shopId);

      if (!shop) {
        return res.status(404).json({
          success: false,
          message: `Shop not found: ${shopId}`,
        });
      }

      if (shop.isActive === false) {
        return res.status(409).json({
          success: false,
          message: `Shop is not accepting orders: ${shopId}`,
        });
      }
    }

    // Prepare orders grouped by shop.
    const shopOrderMap = new Map<
      string,
      {
        shop: mongoose.Types.ObjectId;
        owner: mongoose.Types.ObjectId;
        items: {
          item: mongoose.Types.ObjectId;
          name: string;
          image: string;
          price: number;
          quantity: number;
          subtotal: number;
        }[];
        itemTotal: number;
      }
    >();

    // Add each item to its shop order and calculate subtotals.
    for (const requestedItem of requestedCartItems) {
      const item = itemById.get(requestedItem.itemId)!;
      const shopId = item.shop.toString();
      const subtotal = item.price * requestedItem.quantity;
      const existingShopOrder = shopOrderMap.get(shopId);
      const shop = shopById.get(shopId);

      if (!shop) {
        return res.status(404).json({
          success: false,
          message: `Shop not found: ${shopId}`,
        });
      }

      if (existingShopOrder) {
        existingShopOrder.items.push({
          item: item._id,
          name: item.name,
          image: item.image.url,
          price: item.price,
          quantity: requestedItem.quantity,
          subtotal,
        });
        existingShopOrder.itemTotal += subtotal;
      } else {
        shopOrderMap.set(shopId, {
          shop: item.shop,
          owner: shop.owner,
          items: [
            {
              item: item._id,
              name: item.name,
              image: item.image.url,
              price: item.price,
              quantity: requestedItem.quantity,
              subtotal,
            },
          ],
          itemTotal: subtotal,
        });
      }
    }

    // Calculate the final order pricing.
    const shopOrders = [...shopOrderMap.values()];
    const itemTotal = shopOrders.reduce(
      (total, shopOrder) => total + shopOrder.itemTotal,
      0,
    );
    const deliveryFee = itemTotal >= 500 ? 0 : 40;
    const discount = 0;
    const totalAmount = itemTotal + deliveryFee - discount;

    // Save the new order.
    const order = await Order.create({
      user: user._id,
      shopOrders,

      deliveryAddress: {
        text: addressText.trim(),
        latitude,
        longitude,
      },
      pricing: {
        itemTotal,
        deliveryFee,
        discount,
        totalAmount,
      },
      orderStatus: "placed",
    });

    const payment = await Payment.create({
      order: order._id,
      user: user._id,
      method: paymentMethod,
      status: "pending",
      amount: totalAmount,
      currency: "INR",
      provider: "razorpay",
    });

    if (paymentMethod === "qr") {
      const qr = await createRazorpayQr(totalAmount, order._id.toString());

      payment.qrCodeId = qr.id;

      if (qr.close_by) {
        payment.qrExpiresAt = new Date(qr.close_by * 1000);
      }

      await payment.save();

      console.log("QR CREATED:", {
        qrCodeId: payment.qrCodeId,
        qrExpiresAt: payment.qrExpiresAt,
      });

      return res.status(201).json({
        success: true,
        message: "Payment QR created successfully",
        order,
        payment,
        qr,
      });
    }

    // Handle UPI payment method by creating a Razorpay order.
    if (paymentMethod === "upi") {
  const razorpayOrder = await createRazorpayOrder({
    amountInRupees: totalAmount,
    receipt: order._id.toString(),
  });

  payment.providerOrderId = razorpayOrder.id;
  await payment.save();

  return res.status(201).json({
    success: true,
    message: "Online payment order created successfully",
    order,
    payment,
    razorpay: {
      keyId: getRazorpayKeyId(),
      orderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
    },
  });
}

    // Return the created order.
    return res.status(201).json({
      success: true,
      message: "Order placed successfully",
      order,
    });
  } catch (error) {
    // Log unexpected errors and return a server error.
    console.error("createOrder:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to place order",
    });
  }
};

// get orders by user

// export const getUserOrders = async (req: AuthRequest, res: Response) => {
//   try {
//     const userId = req.userId;

//     if (!userId) {
//       return res.status(401).json({
//         message: "User id not found",
//       });
//     }

//     const orders = await Order.find({ user: userId })
//       .populate("shopOrders.shop", "name owner")
//       .populate("shopOrders.owner", "name email mobile")
//       .sort({ createdAt: -1 })
//       .lean();

//     return res.status(200).json({
//       success: true,
//       orders,
//     });
//   } catch (error) {
//     console.error("getMyOrders:", error);

//     return res.status(500).json({
//       success: false,
//       message: "Failed to fetch orders",
//     });
//   }
// };

// get owner orders

// export const getOwnerOrders = async (req: AuthRequest, res: Response) => {
//   try {
//     const ownerId = req.userId;

//     if (!ownerId) {
//       return res.status(401).json({
//         success: false,
//         message: "User is not authenticated",
//       });
//     }

//     const orders = await Order.find(
//       {
//         "shopOrders.owner": ownerId,
//       },
//       {
//         shopOrders: {
//           $elemMatch: {
//             owner: ownerId,
//           },
//         },
//       },
//     )
//       .populate("user", "name email mobile")
//       .populate("shopOrders.shop", "name owner")
//       .sort({ createdAt: -1 })
//       .lean();

//     return res.status(200).json({
//       success: true,
//       orders,
//     });

//   } catch (error) {
//     console.error("getOwnerOrders:", error);

//     return res.status(500).json({
//       success: false,
//       message: "Failed to fetch owner orders",
//     });
//   }
// };

// Fetch orders for users and owners.

export const getOrders = async (req: AuthRequest, res: Response) => {
  try {
    // Read the authenticated user's ID.
    const userId = req.userId;

    // Require authentication.
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Load the user's role to select the correct order query.
    const user = await User.findById(userId).select("role");

    // Ensure the authenticated user still exists.
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Select only the order fields needed by the clients.
    const orderFields =
      "user shopOrders deliveryAddress pricing orderStatus createdAt deliveredAt";

    if (user.role === "owner") {
      // Find orders containing at least one shop owned by this owner.
      const orders = await Order.find({
        "shopOrders.owner": userId,
      })
        .select(orderFields)
        .sort({ createdAt: -1 })
        .lean();

      // Keep every shop order belonging to this owner.
      const ownerOrders = orders.map((order) => ({
        ...order,
        shopOrders: order.shopOrders.filter(
          (shopOrder) => shopOrder.owner.toString() === userId,
        ),
      }));

      // Populate customer, shop, owner, and item details.
      await Order.populate(ownerOrders, [
        { path: "user", select: "name email mobile" },
        { path: "shopOrders.shop", select: "name owner" },
        { path: "shopOrders.owner", select: "name email mobile" },
        { path: "shopOrders.items.item", select: "name image price" },
      ]);

      // Return the owner's filtered orders.
      return res.status(200).json({
        success: true,
        orders: ownerOrders,
      });
    }

    // Find all orders placed by the authenticated user.
    const orders = await Order.find({ user: userId })
      .select(orderFields)
      .populate("user", "name email mobile")
      .populate("shopOrders.shop", "name owner")
      .populate("shopOrders.owner", "name email mobile")
      .populate("shopOrders.items.item", "name image price")
      .sort({ createdAt: -1 })
      .lean();

    // Return the user's complete orders.
    return res.status(200).json({
      success: true,
      orders,
    });
  } catch (error) {
    // Handle unexpected database or population errors.
    console.error("getOrders:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch orders",
    });
  }
};

// order status change

export const updateOrderStatus = async (req: AuthRequest, res: Response) => {
  try {
    // Read the order identifiers and requested status.
    const { orderId, shopOrderId } = req.params;
    const { status } = req.body as { status?: unknown };

    // Require an authenticated user.
    if (!req.userId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    // Validate the order identifiers.
    if (
      typeof orderId !== "string" ||
      !mongoose.Types.ObjectId.isValid(orderId) ||
      typeof shopOrderId !== "string" ||
      !mongoose.Types.ObjectId.isValid(shopOrderId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid order and shop order ids are required",
      });
    }

    // Validate the requested status.
    if (
      status !== "placed" &&
      status !== "preparing" &&
      status !== "outForDelivery"
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid order status is required",
      });
    }

    const MAX_RETRIES = 3;
    let updatedOrder: any = null;
    let targetShopOrder: any = null;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      // 1. Reload the latest parent order state.
      const candidateOrder = await Order.findById(orderId);

      if (!candidateOrder) {
        return res.status(404).json({
          success: false,
          message: "Order not found",
        });
      }

      // 2. Reject if the parent order is already in a terminal state.
      if (isTerminalOrderStatus(candidateOrder.orderStatus)) {
        return res.status(400).json({
          success: false,
          message: `Cannot update order in ${candidateOrder.orderStatus} status`,
        });
      }

      // 3. Find the requested shop order.
      const candidateShopOrder = candidateOrder.shopOrders.find(
        (candidate) => candidate._id.toString() === shopOrderId,
      );

      if (!candidateShopOrder) {
        return res.status(404).json({
          success: false,
          message: "Shop order not found",
        });
      }

      // 4. Verify that the owner manages this shop order.
      if (candidateShopOrder.owner.toString() !== req.userId) {
        return res.status(403).json({
          success: false,
          message: "You are not authorized to update this shop order",
        });
      }

      // 5. Reject if the shop order itself is already in a terminal state.
      if (isTerminalOrderStatus(candidateShopOrder.orderStatus)) {
        return res.status(400).json({
          success: false,
          message: `Cannot update shop order in ${candidateShopOrder.orderStatus} status`,
        });
      }

      // 6. Check that the status follows the intended sequential flow.
      const statusFlow: OwnerOrderStatus[] = [
        "placed",
        "preparing",
        "outForDelivery",
      ];
      const currentStatusIndex = statusFlow.indexOf(
        candidateShopOrder.orderStatus as OwnerOrderStatus,
      );
      const requestedNextStatus = status as OwnerOrderStatus;
      const nextStatusIndex = statusFlow.indexOf(requestedNextStatus);

      if (
        currentStatusIndex === -1 ||
        nextStatusIndex !== currentStatusIndex + 1
      ) {
        return res.status(400).json({
          success: false,
          message:
            "Order status must follow placed, preparing, and outForDelivery",
        });
      }

      // 7. Calculate proposed parent order status from updated sub-orders snapshot.
      const simulatedShopOrders = candidateOrder.shopOrders.map((candidate) =>
        candidate._id.toString() === shopOrderId
          ? { ...candidate, orderStatus: requestedNextStatus }
          : candidate,
      );
      const nextParentStatus = calculateParentOrderStatus(simulatedShopOrders);

      // 8. Atomic compare-and-swap (CAS) matching _id, __v, and exact subdocument status.
      const currentVersion = candidateOrder.__v;
      const casResult = await Order.findOneAndUpdate(
        {
          _id: orderId,
          __v: currentVersion,
          shopOrders: {
            $elemMatch: {
              _id: candidateShopOrder._id,
              orderStatus: candidateShopOrder.orderStatus,
            },
          },
        },
        {
          $set: {
            "shopOrders.$.orderStatus": requestedNextStatus,
            orderStatus: nextParentStatus,
          },
          $inc: { __v: 1 },
        },
        { returnDocument: "after" },
      );

      if (!casResult) {
        // A concurrent update modified the order; retry if attempts remain.
        if (attempt < MAX_RETRIES - 1) {
          continue;
        }
        return res.status(409).json({
          success: false,
          message: "Concurrent update conflict. Please try again.",
        });
      }

      updatedOrder = casResult;
      targetShopOrder = casResult.shopOrders.find(
        (candidate) => candidate._id.toString() === shopOrderId,
      );
      break;
    }

    if (!updatedOrder || !targetShopOrder) {
      return res.status(500).json({
        success: false,
        message: "Failed to persist updated order status",
      });
    }

    const order = updatedOrder;
    const shopOrder = targetShopOrder;
    const nextStatus = status as OwnerOrderStatus;

    if (nextStatus === "outForDelivery") {
      // Delegate delivery dispatching: readiness barrier, combined assignment, or legacy dispatch
      await handleOrderDeliveryDispatch(order._id, shopOrder._id);

      // Return the updated shop order.
      return res.status(200).json({
        success: true,
        message: "Shop order status updated successfully",
        shopOrder,
      });
    }

    // Return the updated shop order.
    return res.status(200).json({
      success: true,
      message: "Shop order status updated successfully",
      shopOrder,
    });
  } catch (error) {
    // Handle unexpected update errors.
    console.error("updateOrderStatus:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to update shop order status",
    });
  }
};





// get shop orders by owner with server-side pagination

export const getShopOrders = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "User is not authenticated",
      });
    }

    const { shopId } = req.params;

    if (
      typeof shopId !== "string" ||
      !mongoose.Types.ObjectId.isValid(shopId)
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid shop id is required",
      });
    }

    const page = Number(req.query.page ?? 1);
    const limit = Number(req.query.limit ?? 50);

    if (!Number.isInteger(page) || page < 1) {
      return res.status(400).json({
        success: false,
        message: "page must be a positive integer",
      });
    }

    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      return res.status(400).json({
        success: false,
        message: "limit must be a positive integer no greater than 50",
      });
    }

    const user = await User.findById(userId).select("role");

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    if (user.role !== "owner") {
      return res.status(403).json({
        success: false,
        message: "Only owners can view shop orders",
      });
    }

    const shop = await Shop.findById(shopId).select("_id owner");

    if (!shop) {
      return res.status(404).json({
        success: false,
        message: "Shop not found",
      });
    }

    if (shop.owner.toString() !== userId) {
      return res.status(403).json({
        success: false,
        message: "You are not authorized to view orders for this shop",
      });
    }

    const ownerObjectId = new mongoose.Types.ObjectId(userId);

    // One record per matching shop order: unwind the shopOrders array, keep
    // only this shop's entries owned by this owner, then sort newest first.
    // Each remaining record gets its single shop order wrapped back into an
    // array so the response shape stays the same as getOrders.
    const shopOrdersAggregation: mongoose.PipelineStage[] = [
      { $match: { "shopOrders.owner": ownerObjectId } },
      { $unwind: "$shopOrders" },
      {
        $match: {
          "shopOrders.owner": ownerObjectId,
          "shopOrders.shop": shop._id,
        },
      },
      { $addFields: { shopOrders: ["$shopOrders"] } },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          orders: [
            { $skip: (page - 1) * limit },
            { $limit: limit },
          ],
          totalCount: [{ $count: "count" }],
        },
      },
    ];

    const [aggregationResult] = await Order.aggregate(shopOrdersAggregation);

    const orders = aggregationResult?.orders ?? [];
    const totalOrders = aggregationResult?.totalCount[0]?.count ?? 0;

    await Order.populate(orders, [
      { path: "user", select: "name email mobile" },
      { path: "shopOrders.shop", select: "name owner" },
      { path: "shopOrders.items.item", select: "name image price" },
    ]);

    return res.status(200).json({
      success: true,
      orders,
      pagination: {
        currentPage: page,
        limit,
        totalOrders,
        totalPages: Math.ceil(totalOrders / limit),
      },
    });
  } catch (error) {
    console.error("getShopOrders:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch shop orders",
    });
  }
};
