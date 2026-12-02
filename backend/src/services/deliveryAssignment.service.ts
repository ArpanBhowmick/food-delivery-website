import mongoose from "mongoose";
import { Order } from "../models/order.model.js";
import { Shop } from "../models/shop.modal.js";
import { User } from "../models/user.model.js";
import { DeliveryAssignment } from "../models/deliveryAssignment.model.js";
import { getIO } from "../socket/io.js";
import type { IPickupStop } from "../types/delivery.types.js";

/**
 * Validates whether a given GeoJSON location object is a valid 2dsphere Point.
 *
 * Rules:
 * - Must be an object with type === "Point".
 * - coordinates must be an array of exactly 2 numbers [longitude, latitude].
 * - Neither coordinate can be NaN.
 * - Longitude must be within [-180, 180].
 * - Latitude must be within [-90, 90].
 * - Never use [0, 0] (Null Island) as a valid coordinate.
 */
export const isValidGeoLocation = (
  location: any,
): location is { type: "Point"; coordinates: [number, number] } => {
  if (
    !location ||
    typeof location !== "object" ||
    location.type !== "Point" ||
    !Array.isArray(location.coordinates) ||
    location.coordinates.length !== 2
  ) {
    return false;
  }

  const [lng, lat] = location.coordinates;

  if (
    typeof lng !== "number" ||
    typeof lat !== "number" ||
    Number.isNaN(lng) ||
    Number.isNaN(lat) ||
    lng < -180 ||
    lng > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return false;
  }

  // Explicitly reject [0, 0] (Null Island in Atlantic Ocean)
  if (lng === 0 && lat === 0) {
    return false;
  }

  return true;
};

/**
 * Discovers eligible delivery boys within 10 km of the given pickup locations
 * and filters out riders who have reached maximum capacity (>= 3 active orders).
 *
 * Rules:
 * - Invalid locations are excluded.
 * - MongoDB does NOT support $or with multiple $near clauses on a single collection.
 *   Therefore, queries for each valid location are executed independently and deduplicated.
 * - Active orders include:
 *   - Legacy assignments: status in ["accepted", "pickedUp"]
 *   - Combined assignments: status in ["accepted", "collecting", "pickedUp"]
 */
export const findEligibleRidersForLocations = async (
  locations: Array<{ type: "Point"; coordinates: [number, number] }>,
): Promise<mongoose.Types.ObjectId[]> => {
  // 1. Filter to valid locations and deduplicate distinct coordinates
  const validLocations: Array<{ type: "Point"; coordinates: [number, number] }> = [];
  const seenCoordinates = new Set<string>();

  for (const loc of locations) {
    if (isValidGeoLocation(loc)) {
      const coordKey = `${loc.coordinates[0]},${loc.coordinates[1]}`;
      if (!seenCoordinates.has(coordKey)) {
        seenCoordinates.add(coordKey);
        validLocations.push(loc);
      }
    }
  }

  if (validLocations.length === 0) {
    return [];
  }

  // 2. Query nearby riders per distinct valid location within 10 km (10000 m)
  const riderBatches = await Promise.all(
    validLocations.map((loc) =>
      User.find({
        role: "deliveryBoy",
        currentLocation: {
          $near: {
            $geometry: loc,
            $maxDistance: 10000,
          },
        },
      })
        .select("_id")
        .lean(),
    ),
  );

  // 3. Deduplicate candidate rider IDs across all pickup stops
  const candidateIdStrings = Array.from(
    new Set(riderBatches.flatMap((batch) => batch.map((r) => r._id.toString()))),
  );

  if (candidateIdStrings.length === 0) {
    return [];
  }

  const candidateObjectIds = candidateIdStrings.map(
    (id) => new mongoose.Types.ObjectId(id),
  );

  // 4. Capacity filter: exclude riders with >= 3 active orders
  const busyRidersAgg = await DeliveryAssignment.aggregate([
    {
      $match: {
        assignedTo: { $in: candidateObjectIds },
        status: { $in: ["accepted", "collecting", "pickedUp"] },
      },
    },
    {
      $group: {
        _id: "$assignedTo",
        activeCount: { $sum: 1 },
      },
    },
    {
      $match: {
        activeCount: { $gte: 3 },
      },
    },
  ]);

  const busyRiderIdSet = new Set(busyRidersAgg.map((r) => r._id.toString()));

  return candidateObjectIds.filter(
    (objectId) => !busyRiderIdSet.has(objectId.toString()),
  );
};

export interface DispatchResult {
  mode: "legacy" | "combined";
  assignmentCreated: boolean;
  assignmentId?: mongoose.Types.ObjectId | undefined;
}

/**
 * Handles delivery dispatch when a shop order transitions to "outForDelivery".
 *
 * Workflow:
 * 1. Dual-Mode Order Routing:
 *    - If ANY legacy assignment exists for the order, the order is in Legacy Mode.
 *      It preserves per-shop assignment creation and single-shop broadcasting.
 *    - If ZERO legacy assignments exist, the order is in Combined Mode.
 *      It evaluates the parent-order readiness barrier across all required shop orders.
 *
 * 2. Parent-Order Readiness Barrier (Combined Mode):
 *    - Required shop orders are all shop orders where orderStatus !== "cancelled".
 *    - The barrier is satisfied if and only if:
 *        requiredShopOrders.length > 0 &&
 *        requiredShopOrders.every(so => so.orderStatus === "outForDelivery" || so.orderStatus === "delivered")
 *    - If any required shop is still "placed" or "preparing", no assignment is created.
 *
 * 3. Pickup Construction:
 *    - pickups[] contains ONLY shop orders with orderStatus === "outForDelivery".
 *    - Shop orders that are "cancelled" or already "delivered" are excluded from pickups[].
 *
 * 4. Coordinate Safety:
 *    - Never uses [0, 0].
 *    - Never substitutes customer delivery coordinates for pickup coordinates.
 *    - Excludes invalid restaurant locations from geospatial discovery.
 *    - If no valid pickup coordinates exist, persists the assignment but does not
 *      perform location-based broadcasting and logs a warning.
 *
 * 5. Concurrency & Uniqueness:
 *    - The partial unique index on { orderId: 1 } (assignmentType: "combined") prevents duplicates.
 *    - Concurrent duplicate inserts (code 11000) are caught and handled idempotently.
 *
 * 6. Socket.IO Broadcast Resilience:
 *    - Persistence is decoupled from broadcasting.
 *    - Socket.IO failures are caught and logged without losing the persisted assignment.
 *
 * DEFERRED ARCHITECTURAL DECISIONS (Per Phase 4 approved plan):
 * - Automated background recovery / reconciliation of missing assignments is deferred.
 */
export const handleOrderDeliveryDispatch = async (
  orderId: mongoose.Types.ObjectId,
  readyShopOrderId: mongoose.Types.ObjectId,
): Promise<DispatchResult> => {
  // 1. Check whether this order has already entered the legacy delivery pipeline
  const hasLegacyAssignment = await DeliveryAssignment.exists({
    orderId,
    $or: [
      { assignmentType: "legacy" },
      { assignmentType: { $exists: false } },
    ],
  });

  // =========================================================================
  // BRANCH A: LEGACY MODE (In-flight backward compatibility)
  // =========================================================================
  if (hasLegacyAssignment) {
    const order = await Order.findById(orderId);
    if (!order) {
      return { mode: "legacy", assignmentCreated: false };
    }

    const targetShopOrder = order.shopOrders.find((so) =>
      so._id.equals(readyShopOrderId),
    );
    if (!targetShopOrder) {
      return { mode: "legacy", assignmentCreated: false };
    }

    // Check if legacy assignment already exists for this shopOrder (idempotent)
    const existingLegacy = await DeliveryAssignment.findOne({
      orderId,
      shopOrderId: readyShopOrderId,
    });
    if (existingLegacy) {
      return {
        mode: "legacy",
        assignmentCreated: false,
        assignmentId: existingLegacy._id,
      };
    }

    const shop = await Shop.findById(targetShopOrder.shop);
    if (!shop) {
      throw new Error(`Shop not found: ${targetShopOrder.shop}`);
    }

    // Discover riders near this single shop location safely
    let eligibleRiders: mongoose.Types.ObjectId[] = [];
    if (isValidGeoLocation(shop.location)) {
      eligibleRiders = await findEligibleRidersForLocations([shop.location]);
    } else {
      console.warn(
        `[deliveryAssignment.service] Legacy shop ${shop._id} has invalid coordinates. Persisting legacy assignment without location-based broadcast.`,
      );
    }

    let legacyAssignment: any;
    try {
      legacyAssignment = await DeliveryAssignment.create({
        orderId: order._id,
        assignmentType: "legacy",
        shopId: shop._id,
        shopOrderId: targetShopOrder._id,
        assignedTo: null,
        status: "available",
        broadcastedTo: eligibleRiders.map((riderId) => ({
          deliveryBoy: riderId,
          status: "notified",
          notifiedAt: new Date(),
        })),
      });
    } catch (err: any) {
      const isLegacyDuplicate =
        err.code === 11000 &&
        (err.keyPattern?.shopOrderId ||
          err.keyPattern?.orderId ||
          (typeof err.message === "string" &&
            err.message.includes("orderId_1_shopOrderId_1")));

      if (isLegacyDuplicate) {
        const existing = await DeliveryAssignment.findOne({
          orderId,
          shopOrderId: readyShopOrderId,
        });
        return {
          mode: "legacy",
          assignmentCreated: false,
          assignmentId: existing?._id,
        };
      }
      throw err;
    }

    // Best-effort Socket.IO broadcast (failure does not affect persisted record)
    try {
      const io = getIO();
      if (io) {
        for (const riderId of eligibleRiders) {
          io.to(riderId.toString()).emit("new_delivery_request", {
            deliveryAssignmentId: legacyAssignment._id,
            orderId: order._id,
            shopOrderId: targetShopOrder._id,
            shop: {
              name: shop.name,
              address: shop.address,
              location: shop.location,
            },
            deliveryAddress: order.deliveryAddress,
            items: targetShopOrder.items,
            itemTotal: targetShopOrder.itemTotal,
          });
        }
      }
    } catch (socketErr) {
      console.error(
        "[deliveryAssignment.service] Socket.IO broadcast failed for legacy assignment:",
        socketErr,
      );
    }

    return {
      mode: "legacy",
      assignmentCreated: true,
      assignmentId: legacyAssignment._id,
    };
  }

  // =========================================================================
  // BRANCH B: COMBINED MODE (Parent-order readiness barrier)
  // =========================================================================
  const order = await Order.findById(orderId);
  if (!order) {
    return { mode: "combined", assignmentCreated: false };
  }

  // 1. Evaluate required shop orders (excluding cancelled)
  const requiredShopOrders = order.shopOrders.filter(
    (so) => so.orderStatus !== "cancelled",
  );

  if (requiredShopOrders.length === 0) {
    // All portions were cancelled; no delivery assignment required
    return { mode: "combined", assignmentCreated: false };
  }

  // 2. Readiness barrier: all required portions must be ready (outForDelivery or already delivered)
  const isAllReady = requiredShopOrders.every(
    (so) => so.orderStatus === "outForDelivery" || so.orderStatus === "delivered",
  );

  if (!isAllReady) {
    // Some required restaurant portion is still placed or preparing
    console.log(
      `[deliveryAssignment.service] Readiness barrier: Order ${orderId} waiting for all required shops to be ready.`,
    );
    return { mode: "combined", assignmentCreated: false };
  }

  // 3. Build pickup stops: ONLY portions needing pickup (outForDelivery)
  // Portions that are already delivered or cancelled must NEVER be added as pickup stops
  const pendingPickupOrders = requiredShopOrders.filter(
    (so) => so.orderStatus === "outForDelivery",
  );

  if (pendingPickupOrders.length === 0) {
    // All portions were already delivered or cancelled; no new pickups
    return { mode: "combined", assignmentCreated: false };
  }

  // 4. Pre-check if combined assignment already exists (idempotency fast-path)
  const existingCombined = await DeliveryAssignment.findOne({
    orderId: order._id,
    assignmentType: "combined",
  });
  if (existingCombined) {
    return {
      mode: "combined",
      assignmentCreated: false,
      assignmentId: existingCombined._id,
    };
  }

  // 5. Load shop details for participating pickup stops
  const shopIds = pendingPickupOrders.map((so) => so.shop);
  const shops = await Shop.find({ _id: { $in: shopIds } }).lean();
  const shopMap = new Map(shops.map((s) => [s._id.toString(), s]));

  const pickups: IPickupStop[] = pendingPickupOrders.map((so, index) => {
    const shop = shopMap.get(so.shop.toString());
    return {
      shop: so.shop,
      shopOrderId: so._id,
      status: "pending",
      sequence: index,
      shopName: shop?.name || "Restaurant",
      shopAddress: shop?.address || "",
      shopLocation: shop?.location,
      items: so.items.map((it) => ({
        item: it.item,
        name: it.name,
        image: it.image,
        price: it.price,
        quantity: it.quantity,
        subtotal: it.subtotal,
      })),
      itemTotal: so.itemTotal,
    };
  });

  // 6. Discover riders near valid pickup locations safely:
  // - Never use [0, 0].
  // - Never substitute customer delivery coordinates for pickup coordinates.
  // - Exclude invalid restaurant locations.
  // - If no valid pickup coordinates exist, persist without location broadcasting and report.
  const validPickupLocations = pickups
    .map((p) => p.shopLocation)
    .filter(isValidGeoLocation);

  let eligibleRiders: mongoose.Types.ObjectId[] = [];
  if (validPickupLocations.length === 0) {
    console.warn(
      `[deliveryAssignment.service] Warning: No valid pickup coordinates exist for order ${orderId}. Persisting combined assignment without location-based broadcasting.`,
    );
  } else {
    eligibleRiders = await findEligibleRidersForLocations(validPickupLocations);
  }

  // 7. Persist the single combined assignment document
  let combinedAssignment: any;
  try {
    combinedAssignment = await DeliveryAssignment.create({
      orderId: order._id,
      assignmentType: "combined",
      assignedTo: null,
      status: "available",
      pickups,
      broadcastedTo: eligibleRiders.map((riderId) => ({
        deliveryBoy: riderId,
        status: "notified",
        notifiedAt: new Date(),
      })),
      deliveryAddress: order.deliveryAddress
        ? {
            text: order.deliveryAddress.text,
            latitude: order.deliveryAddress.latitude,
            longitude: order.deliveryAddress.longitude,
          }
        : undefined,
    });
  } catch (error: any) {
    // 8. Concurrency protection via unique index on { orderId: 1, assignmentType: "combined" }
    const isCombinedOrderDuplicate =
      error.code === 11000 &&
      (error.keyPattern?.orderId ||
        (typeof error.message === "string" &&
          error.message.includes("orderId_1")));

    if (isCombinedOrderDuplicate) {
      console.log(
        `[deliveryAssignment.service] Concurrency duplicate caught for order ${orderId}. Returning idempotently.`,
      );
      const existing = await DeliveryAssignment.findOne({
        orderId: order._id,
        assignmentType: "combined",
      });
      return {
        mode: "combined",
        assignmentCreated: false,
        assignmentId: existing?._id,
      };
    }

    // Re-throw any unrelated E11000 (e.g. pickup code collision) or other database errors
    throw error;
  }

  // 9. Best-effort Socket.IO broadcasting to discovered eligible riders
  try {
    const io = getIO();
    if (io) {
      const broadcastPayload = {
        deliveryAssignmentId: combinedAssignment._id,
        orderId: order._id,
        assignmentType: "combined",
        deliveryAddress: order.deliveryAddress,
        pickups: combinedAssignment.pickups.map((p: any) => ({
          shopId: p.shop,
          shopOrderId: p.shopOrderId,
          shopName: p.shopName,
          shopAddress: p.shopAddress,
          shopLocation: p.shopLocation,
          items: p.items,
          itemTotal: p.itemTotal,
        })),
        totalPickups: combinedAssignment.pickups.length,
      };

      for (const riderId of eligibleRiders) {
        io.to(riderId.toString()).emit("new_delivery_request", broadcastPayload);
      }
    }
  } catch (socketErr) {
    console.error(
      "[deliveryAssignment.service] Socket.IO broadcast failed for combined assignment:",
      socketErr,
    );
  }

  return {
    mode: "combined",
    assignmentCreated: true,
    assignmentId: combinedAssignment._id,
  };
};
