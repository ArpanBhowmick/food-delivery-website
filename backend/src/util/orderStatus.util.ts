export type OrderStatus =
  | "placed"
  | "preparing"
  | "outForDelivery"
  | "delivered"
  | "cancelled";

const VALID_STATUSES = new Set<string>([
  "placed",
  "preparing",
  "outForDelivery",
  "delivered",
  "cancelled",
]);

export interface ShopOrderLike {
  orderStatus: OrderStatus | string;
}

/**
 * Checks whether an order or sub-order status is terminal (cannot be transitioned further).
 */
export const isTerminalOrderStatus = (
  status: OrderStatus | string,
): boolean => {
  return status === "delivered" || status === "cancelled";
};

/**
 * Calculates the parent Order status from its child shopOrders based on unified delivery rules:
 * - Empty shop-order array -> throws error.
 * - Invalid or unsupported status -> throws error.
 * - All shop orders cancelled -> 'cancelled'.
 * - All active (non-cancelled) shop orders delivered -> 'delivered'.
 * - All active shop orders outForDelivery or delivered -> 'outForDelivery'.
 * - At least one active shop order preparing, outForDelivery, or delivered -> 'preparing'.
 * - All active shop orders placed -> 'placed'.
 */
export const calculateParentOrderStatus = (
  shopOrders: ShopOrderLike[],
): OrderStatus => {
  if (!Array.isArray(shopOrders) || shopOrders.length === 0) {
    throw new Error("Invalid input: shopOrders array cannot be empty");
  }

  // Validate every status against the approved enum set
  for (const so of shopOrders) {
    if (
      !so ||
      typeof so.orderStatus !== "string" ||
      !VALID_STATUSES.has(so.orderStatus)
    ) {
      throw new Error(
        `Invalid or unsupported shop order status: '${so?.orderStatus}'`,
      );
    }
  }

  // If all shop orders are cancelled, parent order is cancelled
  const allCancelled = shopOrders.every((so) => so.orderStatus === "cancelled");
  if (allCancelled) {
    return "cancelled";
  }

  // Exclude cancelled portions to evaluate remaining active shop orders
  const activeShopOrders = shopOrders.filter(
    (so) => so.orderStatus !== "cancelled",
  );

  if (activeShopOrders.length === 0) {
    return "cancelled";
  }

  // 1. All active shop orders delivered -> parent is delivered
  if (activeShopOrders.every((so) => so.orderStatus === "delivered")) {
    return "delivered";
  }

  // 2. All active shop orders are outForDelivery or delivered -> parent is outForDelivery
  if (
    activeShopOrders.every(
      (so) =>
        so.orderStatus === "outForDelivery" || so.orderStatus === "delivered",
    )
  ) {
    return "outForDelivery";
  }

  // 3. At least one active portion is in progress (preparing, outForDelivery, delivered) -> parent is preparing
  if (
    activeShopOrders.some(
      (so) =>
        so.orderStatus === "preparing" ||
        so.orderStatus === "outForDelivery" ||
        so.orderStatus === "delivered",
    )
  ) {
    return "preparing";
  }

  // 4. All active shop orders placed -> parent is placed
  if (activeShopOrders.every((so) => so.orderStatus === "placed")) {
    return "placed";
  }

  return "placed";
};
