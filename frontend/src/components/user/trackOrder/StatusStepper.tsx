import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  MapPin,
  ChefHat,
  Navigation2,
  CheckCircle2,
} from "lucide-react";
import useOrderApi from "@/hook/useOrderApi";
import useDeliveryApi from "@/hook/useDeliveryApi";

// Hardcoded fallback constants preserving original template content
const FALLBACK_IMAGE =
  "https://lh3.googleusercontent.com/aida-public/AB6AXuBPYSO5M3JcmeHMMexFwTYcf4QmpFyel8FABJ9z04DzlB024YVepV0jwD-aSMKngih1x1vD5-ECsErnbqr3ohLlo1ZibrmdP8zwVajarmbCW6eza_btkRtN5u8hPWBG8sV9DX7LvgBB2aTOTmOamkrhyxAEWLpLafjnFtwZ3wdv0y8Eet7DhqJIeM5iGZEZMn5vo5lYtsroA7GNCaANa1lSf0n0re-f4rhaRJw8YUhdkg3BxUhly6Px";
const FALLBACK_RESTAURANT = "Bella Napoli Pizzeria";
const FALLBACK_ITEMS = "2 items: Margherita Pizza x1, Truffle Fries x1";
const FALLBACK_ADDRESS = "123 Main St, City";
const FALLBACK_ORDER_NUMBER = "Z-84920";
const FALLBACK_ETA = "Est. delivery in 18 mins";

export interface ShopOrderItem {
  _id?: string;
  item?: {
    _id: string;
    name: string;
    image: string;
    price: number;
  };
  name: string;
  image: string;
  price: number;
  quantity: number;
  subtotal?: number;
}

export interface ShopOrder {
  _id: string;
  shop: {
    _id?: string;
    id?: string;
    name: string;
    owner?: string;
  };
  owner?:
    | {
        _id?: string;
        name?: string;
        email?: string;
        mobile?: string;
      }
    | string;
  items: ShopOrderItem[];
  itemTotal: number;
  orderStatus:
    | "placed"
    | "preparing"
    | "outForDelivery"
    | "delivered"
    | "cancelled";
  createdAt?: string;
  updatedAt?: string;
}

export interface DashboardActiveOrder {
  _id: string;
  orderStatus:
    | "placed"
    | "preparing"
    | "outForDelivery"
    | "delivered"
    | "cancelled";
  createdAt: string;
  deliveredAt?: string;
  updatedAt?: string;
  deliveryAddress: {
    text: string;
    latitude: number;
    longitude: number;
  };
  pricing: {
    itemTotal: number;
    deliveryFee: number;
    discount: number;
    totalAmount: number;
  };
  shopOrders: ShopOrder[];
}

export interface PickupStopTracking {
  shopId: string;
  shopOrderId: string;
  shopName: string;
  status: "pending" | "verified" | "pickedUp" | "cancelled";
  pickedUpAt?: string | null;
}

export interface DeliveryBoyTracking {
  id: string;
  name: string;
  mobile: string;
  currentLocation?: {
    type: "Point";
    coordinates: [number, number];
  } | null;
}

export interface DashboardDeliveryTracking {
  deliveryAssignmentId: string;
  assignmentType: "combined" | "legacy";
  orderId: string;
  status:
    | "available"
    | "accepted"
    | "collecting"
    | "pickedUp"
    | "delivered"
    | "cancelled";
  totalPickups?: number;
  pickups?: PickupStopTracking[];
  deliveryBoy?: DeliveryBoyTracking | null;
  acceptedAt?: string | null;
  pickedUpAt?: string | null;
  deliveredAt?: string | null;
}

export interface UserActiveOrderProps {
  selectedAddress?: string;
  onTrackOrder?: () => void;
  order?: DashboardActiveOrder | null;
  tracking?: DashboardDeliveryTracking | null;
}

const ACTIVE_STATUS_SET = new Set<string>([
  "placed",
  "preparing",
  "outForDelivery",
]);

/**
 * Selects the customer's active parent order.
 * - Prioritizes in-flight active orders (placed, preparing, outForDelivery) sorted by createdAt descending.
 * - If currently viewing an order that transitions to delivered, retains it so the customer sees the Delivered state.
 * - On initial load when no active order exists, returns null (does not display stale delivered orders).
 */
export const selectActiveOrder = (
  orders: DashboardActiveOrder[],
  currentTrackedOrderId: string | null = null,
): DashboardActiveOrder | null => {
  if (!Array.isArray(orders) || orders.length === 0) return null;

  // 1. Give priority to newer active in-flight orders
  const activeOrders = orders.filter((o) =>
    ACTIVE_STATUS_SET.has(o.orderStatus),
  );

  if (activeOrders.length > 0) {
    activeOrders.sort((a, b) => {
      const timeA = new Date(a.createdAt).getTime() || 0;
      const timeB = new Date(b.createdAt).getTime() || 0;
      return timeB - timeA;
    });
    return activeOrders[0];
  }

  // 2. If no in-flight active orders exist, check if the currently tracked order transitioned to delivered
  if (currentTrackedOrderId) {
    const retainedDelivered = orders.find(
      (o) =>
        o._id === currentTrackedOrderId && o.orderStatus === "delivered",
    );
    if (retainedDelivered) {
      return retainedDelivered;
    }
  }

  return null;
};

const getOrderImage = (order: DashboardActiveOrder): string => {
  for (const shopOrder of order.shopOrders ?? []) {
    for (const item of shopOrder.items ?? []) {
      const img = item.image || item.item?.image;
      if (img && typeof img === "string" && img.trim()) return img;
    }
  }
  return FALLBACK_IMAGE;
};

const getRestaurantTitle = (order: DashboardActiveOrder): string => {
  const names = Array.from(
    new Set(
      (order.shopOrders ?? [])
        .filter((so) => so.orderStatus !== "cancelled")
        .map((so) => so.shop?.name)
        .filter((name): name is string => Boolean(name && name.trim())),
    ),
  );

  if (names.length === 0) return FALLBACK_RESTAURANT;
  if (names.length === 1) return names[0];
  return `${names[0]} +${names.length - 1} more`;
};

const getItemsSummary = (order: DashboardActiveOrder): string => {
  const activeShopOrders = (order.shopOrders ?? []).filter(
    (so) => so.orderStatus !== "cancelled",
  );
  const items = activeShopOrders.flatMap((so) => so.items ?? []);
  if (items.length === 0) return FALLBACK_ITEMS;

  const totalQuantity = items.reduce(
    (sum, it) => sum + (typeof it.quantity === "number" ? it.quantity : 1),
    0,
  );

  const first = items[0];
  const firstName = first.name || first.item?.name || "Item";

  if (items.length === 1) {
    return `${totalQuantity} item${totalQuantity > 1 ? "s" : ""}: ${firstName} x${first.quantity ?? 1}`;
  }

  if (items.length === 2) {
    const second = items[1];
    const secondName = second.name || second.item?.name || "Item";
    return `${totalQuantity} items: ${firstName} x${first.quantity ?? 1}, ${secondName} x${second.quantity ?? 1}`;
  }

  return `${totalQuantity} items: ${firstName} x${first.quantity ?? 1} +${items.length - 1} more`;
};

const formatTime = (isoString?: string | null): string => {
  if (!isoString) return "";
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
};

const getTimelineDetails = (
  order: DashboardActiveOrder,
  tracking: DashboardDeliveryTracking | null,
) => {
  const status = order.orderStatus;
  const activeShops = (order.shopOrders ?? []).filter(
    (so) => so.orderStatus !== "cancelled",
  );
  const preparingShops = activeShops.filter(
    (so) => so.orderStatus === "preparing",
  );
  const readyShops = activeShops.filter(
    (so) =>
      so.orderStatus === "outForDelivery" || so.orderStatus === "delivered",
  );

  const totalActive = activeShops.length;
  const preparingCount = preparingShops.length;
  const readyCount = readyShops.length;

  if (status === "placed") {
    return {
      stepIndex: 0,
      badgeText: "Order Placed",
      IconComponent: ChefHat,
      headline: "Order confirmed",
      subMessage: order.createdAt
        ? `Placed at ${formatTime(order.createdAt)}`
        : FALLBACK_ETA,
    };
  }

  if (status === "preparing") {
    if (totalActive > 1) {
      if (readyCount === 0) {
        return {
          stepIndex: 1,
          badgeText: "In Preparation",
          IconComponent: ChefHat,
          headline: "Preparing your order",
          subMessage:
            preparingCount > 0
              ? `${preparingCount} of ${totalActive} kitchens preparing`
              : FALLBACK_ETA,
        };
      }
      if (readyCount < totalActive) {
        return {
          stepIndex: 1,
          badgeText: "In Preparation",
          IconComponent: ChefHat,
          headline: `${readyCount} of ${totalActive} restaurants ready`,
          subMessage:
            preparingCount > 0
              ? `${preparingCount} kitchen${preparingCount > 1 ? "s" : ""} cooking`
              : "Kitchen in progress",
        };
      }
      return {
        stepIndex: 1,
        badgeText: "In Preparation",
        IconComponent: ChefHat,
        headline: "All restaurants ready",
        subMessage: "Finding delivery partner",
      };
    }

    return {
      stepIndex: 1,
      badgeText: "In Preparation",
      IconComponent: ChefHat,
      headline: "Preparing your order",
      subMessage: order.createdAt ? "Kitchen in progress" : FALLBACK_ETA,
    };
  }

  if (status === "outForDelivery") {
    const riderName = tracking?.deliveryBoy?.name;
    const riderMobile = tracking?.deliveryBoy?.mobile;
    const acceptedAtTime = tracking?.acceptedAt
      ? formatTime(tracking.acceptedAt)
      : null;
    const pickedUpAtTime = tracking?.pickedUpAt
      ? formatTime(tracking.pickedUpAt)
      : null;

    if (!tracking || tracking.status === "available") {
      return {
        stepIndex: 2,
        badgeText: "Out for Delivery",
        IconComponent: Navigation2,
        headline: "All restaurants ready",
        subMessage: "Finding a delivery partner",
      };
    }

    if (tracking.status === "accepted") {
      const riderDisplay = riderName
        ? riderMobile
          ? `${riderName} (${riderMobile})`
          : riderName
        : "Delivery partner";

      return {
        stepIndex: 2,
        badgeText: "Out for Delivery",
        IconComponent: Navigation2,
        headline: `Rider: ${riderDisplay}`,
        subMessage: acceptedAtTime
          ? `Accepted at ${acceptedAtTime}`
          : "Heading to pickup",
      };
    }

    if (tracking.status === "collecting") {
      const pickups = tracking.pickups ?? [];
      const pickedUpCount = pickups.filter(
        (p) => p.status === "pickedUp",
      ).length;
      const totalPickups = pickups.length || totalActive;

      const riderDisplay = riderName
        ? riderMobile
          ? `${riderName} (${riderMobile})`
          : riderName
        : "Rider";

      return {
        stepIndex: 2,
        badgeText: "Out for Delivery",
        IconComponent: Navigation2,
        headline: `${riderDisplay} collecting (${pickedUpCount}/${totalPickups})`,
        subMessage: acceptedAtTime
          ? `Dispatched at ${acceptedAtTime}`
          : "Collecting from restaurants",
      };
    }

    if (tracking.status === "pickedUp") {
      const riderDisplay = riderName
        ? riderMobile
          ? `${riderName} (${riderMobile})`
          : riderName
        : "Rider";

      return {
        stepIndex: 2,
        badgeText: "Out for Delivery",
        IconComponent: Navigation2,
        headline: "All orders collected!",
        subMessage: pickedUpAtTime
          ? `Picked up at ${pickedUpAtTime}`
          : `${riderDisplay} heading to you`,
      };
    }

    return {
      stepIndex: 2,
      badgeText: "Out for Delivery",
      IconComponent: Navigation2,
      headline: "Order out for delivery",
      subMessage: riderName ? `${riderName} on the way` : FALLBACK_ETA,
    };
  }

  if (status === "delivered") {
    return {
      stepIndex: 3,
      badgeText: "Delivered",
      IconComponent: CheckCircle2,
      headline: "Order delivered",
      subMessage: order.deliveredAt
        ? `Delivered at ${formatTime(order.deliveredAt)}`
        : "Delivered",
    };
  }

  return {
    stepIndex: 0,
    badgeText: status || "In Preparation",
    IconComponent: ChefHat,
    headline: "Order update",
    subMessage: formatTime(order.createdAt) || FALLBACK_ETA,
  };
};

export default function StatusStepper({
  selectedAddress = FALLBACK_ADDRESS,
  onTrackOrder,
  order: orderProp,
  tracking: trackingProp,
}: UserActiveOrderProps) {
  const { getOrders } = useOrderApi();
  const { getUserDeliveryTracking } = useDeliveryApi();
  const navigate = useNavigate();

  const [fetchedOrder, setFetchedOrder] =
    useState<DashboardActiveOrder | null>(null);
  const [fetchedTracking, setFetchedTracking] =
    useState<DashboardDeliveryTracking | null>(null);

  const activeOrder = orderProp !== undefined ? orderProp : fetchedOrder;
  const deliveryTracking =
    trackingProp !== undefined ? trackingProp : fetchedTracking;

  const isMountedRef = useRef(true);
  const isFetchingRef = useRef(false);
  const requestIdRef = useRef(0);
  const currentTrackedOrderIdRef = useRef<string | null>(null);

  const fetchActiveOrder = useCallback(async () => {
    if (orderProp !== undefined) return;

    if (isFetchingRef.current) return;
    isFetchingRef.current = true;
    const currentRequestId = ++requestIdRef.current;

    try {
      const ordersResponse = await getOrders();
      if (
        !isMountedRef.current ||
        currentRequestId !== requestIdRef.current
      )
        return;

      const ordersList: DashboardActiveOrder[] =
        ordersResponse?.orders ?? [];
      const selected = selectActiveOrder(
        ordersList,
        currentTrackedOrderIdRef.current,
      );

      if (!selected) {
        currentTrackedOrderIdRef.current = null;
        setFetchedOrder(null);
        setFetchedTracking(null);
        return;
      }

      currentTrackedOrderIdRef.current = selected._id;
      setFetchedOrder(selected);

      // Attempt to load delivery tracking if available
      let trackingData: DashboardDeliveryTracking | null = null;
      try {
        const trackingResponse = await getUserDeliveryTracking(
          selected._id,
        );
        if (
          isMountedRef.current &&
          currentRequestId === requestIdRef.current &&
          trackingResponse?.success &&
          Array.isArray(trackingResponse.tracking) &&
          trackingResponse.tracking.length > 0
        ) {
          trackingData = trackingResponse.tracking[0];
        }
      } catch {
        // Expected HTTP 404 before readiness barrier/dispatch; preserve order
      }

      if (
        !isMountedRef.current ||
        currentRequestId !== requestIdRef.current
      )
        return;
      setFetchedTracking(trackingData);
    } catch (err) {
      console.error(
        "[StatusStepper] Failed to refresh active order:",
        err,
      );
      // Preserve last successful data on transient error
    } finally {
      isFetchingRef.current = false;
    }
  }, [getOrders, getUserDeliveryTracking, orderProp]);

  useEffect(() => {
    isMountedRef.current = true;

    // Initial fetch
    fetchActiveOrder();

    // 10-second polling interval
    const intervalId = setInterval(() => {
      fetchActiveOrder();
    }, 10000);

    return () => {
      isMountedRef.current = false;
      clearInterval(intervalId);
    };
  }, [fetchActiveOrder]);

  if (!activeOrder) {
    return null;
  }

  const orderNumber =
    activeOrder._id?.slice(-6).toUpperCase() || FALLBACK_ORDER_NUMBER;
  const restaurantTitle =
    getRestaurantTitle(activeOrder) || FALLBACK_RESTAURANT;
  const orderImage = getOrderImage(activeOrder) || FALLBACK_IMAGE;
  const itemsSummary = getItemsSummary(activeOrder) || FALLBACK_ITEMS;
  const addressText =
    activeOrder.deliveryAddress?.text || selectedAddress || FALLBACK_ADDRESS;
  const timeline = getTimelineDetails(activeOrder, deliveryTracking);
  const orderTotal = activeOrder.pricing?.totalAmount;

  const handleTrackClick = () => {
    if (onTrackOrder) {
      onTrackOrder();
    } else if (activeOrder._id) {
      navigate(`/orders/${activeOrder._id}/trackOrder`);
    }
  };

  return (
    <section
      id="active-order-section"
      className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-6 sm:mt-8 lg:mt-10"
    >
      <div className="bg-white rounded-3xl p-4 sm:p-5 lg:p-6 shadow-sm border border-purple-100 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4 sm:gap-5 lg:gap-6 relative overflow-hidden ring-1 ring-purple-100/60">
        {/* Order Info */}
        <div className="flex items-center gap-4 min-w-0 lg:shrink-0 lg:max-w-xs xl:max-w-sm">
          <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-purple-50 overflow-hidden shrink-0 shadow-xs border border-purple-100 flex items-center justify-center">
            <img
              src={orderImage}
              alt={restaurantTitle}
              className="w-full h-full object-cover"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).src = FALLBACK_IMAGE;
              }}
            />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] flex items-center gap-1.5 font-bold">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                {timeline.badgeText || "In Preparation"}
              </span>
              <span className="text-[12px] font-semibold text-slate-400">
                Order #{orderNumber}
              </span>
            </div>
            <h3 className="text-[17px] sm:text-[19px] font-bold text-[#0f172a] truncate">
              {restaurantTitle}
            </h3>
            <p className="text-[13px] text-slate-600 truncate">
              {itemsSummary}
              {typeof orderTotal === "number" && (
                <span className="font-semibold text-slate-800 ml-1.5">
                  · ₹{orderTotal}
                </span>
              )}
            </p>
            <div className="flex items-center gap-1.5 text-slate-500 text-[12px] pt-0.5">
              <MapPin className="w-4 h-4 text-[#6d28d9] shrink-0" />
              <span className="truncate">Delivering to {addressText}</span>
            </div>
          </div>
        </div>

        {/* Progress Timeline */}
        <div className="flex-1 w-full min-w-0 self-center py-3 px-3 sm:px-4 rounded-2xl bg-[#f8f7ff] border border-purple-100/80 flex flex-col justify-center space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] sm:text-[12px] md:text-[13px]">
            <span className="text-[#6d28d9] font-bold flex items-center gap-1.5 min-w-0">
              <timeline.IconComponent className="w-4 h-4 text-[#6d28d9] shrink-0" />
              <span className="truncate">{timeline.headline}</span>
            </span>
            <span className="text-slate-500 font-medium text-[10px] sm:text-[11px] md:text-[12px] whitespace-nowrap">
              {timeline.subMessage}
            </span>
          </div>

          {/* 3-Stage Progress Timeline */}
          <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
            <div
              className={`h-1.5 sm:h-2 rounded-full ${
                timeline.stepIndex === 0
                  ? "bg-[#6d28d9] relative overflow-hidden"
                  : timeline.stepIndex > 0
                    ? "bg-[#6d28d9]"
                    : "bg-purple-100"
              }`}
            >
              {timeline.stepIndex === 0 && (
                <div className="w-full h-full bg-[#a855f7] animate-pulse" />
              )}
            </div>
            <div
              className={`h-1.5 sm:h-2 rounded-full ${
                timeline.stepIndex === 1
                  ? "bg-[#6d28d9] relative overflow-hidden"
                  : timeline.stepIndex > 1
                    ? "bg-[#6d28d9]"
                    : "bg-purple-100"
              }`}
            >
              {timeline.stepIndex === 1 && (
                <div className="w-full h-full bg-[#a855f7] animate-pulse" />
              )}
            </div>
            <div
              className={`h-1.5 sm:h-2 rounded-full ${
                timeline.stepIndex === 2
                  ? "bg-[#6d28d9] relative overflow-hidden"
                  : timeline.stepIndex > 2
                    ? "bg-[#6d28d9]"
                    : "bg-purple-100"
              }`}
            >
              {timeline.stepIndex === 2 && (
                <div className="w-full h-full bg-[#a855f7] animate-pulse" />
              )}
            </div>
          </div>

          {/* 3 Stage Labels */}
          <div className="flex items-center justify-between text-[10px] sm:text-[11px] text-slate-500 font-medium">
            <span
              className={
                timeline.stepIndex === 0
                  ? "text-[#6d28d9] font-bold"
                  : timeline.stepIndex > 0
                    ? "text-[#6d28d9] font-semibold"
                    : ""
              }
            >
              Confirmed
            </span>
            <span
              className={
                timeline.stepIndex === 1
                  ? "text-[#6d28d9] font-bold"
                  : timeline.stepIndex > 1
                    ? "text-[#6d28d9] font-semibold"
                    : ""
              }
            >
              Preparing
            </span>
            <span
              className={
                timeline.stepIndex >= 2 ? "text-[#6d28d9] font-bold" : ""
              }
            >
              Out for delivery
            </span>
          </div>

          {/* Granular Individual Pickup Stops Progress (displayed when combined delivery assignment exists) */}
          {activeOrder.orderStatus === "outForDelivery" &&
            deliveryTracking?.pickups &&
            deliveryTracking.pickups.length > 0 && (
              <div className="pt-2 border-t border-purple-100/70 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-500 font-semibold text-[10px] sm:text-[11px] shrink-0">
                  Pickups:
                </span>
                {deliveryTracking.pickups.map((stop, idx) => {
                  const isCollected = stop.status === "pickedUp";
                  return (
                    <span
                      key={stop.shopOrderId || idx}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-medium border transition-colors ${
                        isCollected
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : "bg-white text-slate-600 border-slate-200"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          isCollected ? "bg-emerald-500" : "bg-amber-400"
                        }`}
                      />
                      <span className="truncate max-w-[120px]">
                        {stop.shopName || "Restaurant"}
                      </span>
                      <span className="font-semibold text-[9px] sm:text-[10px]">
                        {isCollected ? "✓ Picked Up" : "Pending"}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}
        </div>

        {/* Action Button */}
        <div className="flex items-center lg:flex-col justify-stretch sm:justify-end gap-2 shrink-0 w-full sm:w-auto">
          <button
            type="button"
            onClick={handleTrackClick}
            className="w-full sm:w-auto px-5 sm:px-6 py-2.5 sm:py-3 rounded-full bg-[#6d28d9] hover:bg-[#5b21b6] text-white text-[13px] sm:text-[14px] font-bold flex items-center justify-center gap-2 shadow-md shadow-purple-500/20 transition-all active:scale-[0.98] cursor-pointer"
          >
            <Navigation2 className="w-4 h-4" />
            <span>Track Order</span>
          </button>
        </div>
      </div>
    </section>
  );
}
