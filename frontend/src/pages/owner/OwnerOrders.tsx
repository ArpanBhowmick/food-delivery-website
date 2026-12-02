import { Fragment, useEffect, useMemo, useState } from "react";
import useDeliveryApi from "@/hook/useDeliveryApi";
import useOrderApi from "@/hook/useOrderApi";
import {
  AlertCircle,
  Bike,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Layers,
  MapPin,
  Phone,
  Search,
  Shield,
  Store,
  User,
  Utensils,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// Define order status values
type OrderStatus = "placed" | "preparing" | "outForDelivery" | "cancelled";

// Define customer details
interface OrderUser {
  name: string;
  email?: string;
  mobile?: string;
}

// Define item details
interface OrderItem {
  name: string;
  image?: string | { url?: string };
  quantity: number;
  price: number;
}

// Define a shop's order section
interface ShopOrder {
  _id: string;
  shop: {
    _id: string;
    name: string;
    owner: string;
  };
  items: OrderItem[];
  itemTotal: number;
  orderStatus: OrderStatus;
}

// Define the complete order shape
interface Order {
  _id: string;
  user: OrderUser;
  createdAt: string;
  paymentMethod?: string;
  deliveryAddress?: { text: string };
  pricing?: { totalAmount: number };
  orderStatus: OrderStatus;
  shopOrders: ShopOrder[];
}

// Convert status values into readable text
const formatStatus = (status: string) => {
  if (status === "outForDelivery") return "Out for Delivery";
  return status.charAt(0).toUpperCase() + status.slice(1);
};

// Convert delivery status values into readable text
const formatDeliveryStatus = (status?: string) => {
  if (!status) return "Pending";
  switch (status) {
    case "available":
      return "Awaiting Partner";
    case "accepted":
      return "Partner Assigned";
    case "collecting":
      return "Collecting Stops";
    case "pickedUp":
      return "Out for Delivery";
    case "delivered":
      return "Delivered";
    case "cancelled":
      return "Cancelled";
    default:
      return status.charAt(0).toUpperCase() + status.slice(1);
  }
};

// Format timestamp helper
const formatTimestamp = (timestamp?: string | Date) => {
  if (!timestamp) return null;
  const date = new Date(timestamp);
  if (isNaN(date.getTime())) return null;
  return date.toLocaleString([], {
    day: "2-digit",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
};

// Helper for delivery step status
const getStepStatus = (
  stepKey: "created" | "accepted" | "pickedUp" | "delivered",
  status?: string
) => {
  if (!status) return { done: false, active: false };

  if (stepKey === "created") {
    return { done: true, active: status === "available" };
  }
  if (stepKey === "accepted") {
    const isDone = [
      "accepted",
      "collecting",
      "pickedUp",
      "delivered",
    ].includes(status);
    return {
      done: isDone,
      active: status === "accepted" || status === "collecting",
    };
  }
  if (stepKey === "pickedUp") {
    const isDone = ["pickedUp", "delivered"].includes(status);
    return { done: isDone, active: status === "pickedUp" };
  }
  if (stepKey === "delivered") {
    const isDone = status === "delivered";
    return { done: isDone, active: status === "delivered" };
  }
  return { done: false, active: false };
};

// Get an item's image URL
const getImageUrl = (image: OrderItem["image"]) => {
  if (!image) return null;
  return typeof image === "string" ? image : image?.url;
};

export default function OwnerOrders() {
  const { getOrders, updateOrderStatus } = useOrderApi();
  const { verifyPickupCode, confirmPickup, getDeliveryAssignmentDetails } =
    useDeliveryApi();

  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [orderStatuses, setOrderStatuses] = useState<Record<string, OrderStatus>>(
    {}
  );

  const [selectedShopId, setSelectedShopId] = useState("all");
  const [statusTab, setStatusTab] = useState<
    "active" | "preparing" | "outForDelivery" | "all"
  >("active");
  const [searchQuery, setSearchQuery] = useState("");

  // FAST-PASS Pickup Code state (top-right)
  const [pickupCode, setPickupCode] = useState("");
  const [pickupLoading, setPickupLoading] = useState(false);
  const [pickupError, setPickupError] = useState<string | null>(null);
  const [pickupSuccess, setPickupSuccess] = useState<string | null>(null);

  const [verifiedAssignment, setVerifiedAssignment] = useState<{
    deliveryAssignmentId: string;
    orderId: string;
    shopOrderId: string;
    shopId: string;
    deliveryBoyId?: string;
    status: string;
    assignmentType?: string;
    pickupStatus?: string;
  } | null>(null);

  // Delivery Information Modal state
  const [deliveryDetailsOpen, setDeliveryDetailsOpen] = useState(false);
  const [selectedDeliveryOrder, setSelectedDeliveryOrder] = useState<{
    orderId: string;
    shopOrderId: string;
  } | null>(null);
  const [deliveryDetails, setDeliveryDetails] = useState<any>(null);
  const [deliveryDetailsLoading, setDeliveryDetailsLoading] = useState(false);

  // In-modal pickup verification state
  const [modalPickupCode, setModalPickupCode] = useState("");
  const [modalPickupLoading, setModalPickupLoading] = useState(false);
  const [modalPickupError, setModalPickupError] = useState<string | null>(null);
  const [modalPickupSuccess, setModalPickupSuccess] = useState<string | null>(
    null
  );

  // Load the owner's orders on mount
  useEffect(() => {
    const fetchOrders = async () => {
      try {
        setLoading(true);
        const response = await getOrders();
        setOrders(response.orders || []);
      } catch (error) {
        console.error("Failed to fetch owner orders:", error);
      } finally {
        setLoading(false);
      }
    };

    fetchOrders();
  }, []);

  // Build a unique list of the owner's shops from their active orders
  const shops = useMemo(() => {
    return Array.from(
      new Map(
        orders.flatMap((order) =>
          order.shopOrders.map((shopOrder) => [
            shopOrder.shop._id,
            shopOrder.shop,
          ])
        )
      ).values()
    );
  }, [orders]);

  // Update order status: strictly placed -> preparing -> outForDelivery
  const handleStatusChange = async (
    orderId: string,
    shopOrderId: string,
    newStatus: OrderStatus
  ) => {
    try {
      await updateOrderStatus(orderId, shopOrderId, newStatus);
      setOrderStatuses((prev) => ({
        ...prev,
        [shopOrderId]: newStatus,
      }));
    } catch (error) {
      console.error("Failed to update status:", error);
    }
  };

  // Pickup code verification (FAST-PASS)
  const handleVerifyPickupCode = async () => {
    const trimmed = pickupCode.trim();
    if (!trimmed) {
      setPickupError("Please enter a 6-character pickup code.");
      return;
    }

    // Backend generates 6-character alphanumeric codes via generateBase62Code()
    if (!/^[0-9a-zA-Z]{6}$/.test(trimmed)) {
      setPickupError(
        "Pickup code must be exactly 6 alphanumeric characters (e.g. 7kX9B2)."
      );
      return;
    }

    setPickupLoading(true);
    setPickupError(null);
    setPickupSuccess(null);

    try {
      // Preserves case sensitivity and trimmed whitespace
      const response = await verifyPickupCode(trimmed);
      const assignment = response.assignment;
      setVerifiedAssignment(assignment);

      // Check if combined assignment was already confirmed atomically on backend
      if (
        assignment?.assignmentType === "combined" ||
        assignment?.pickupStatus === "pickedUp"
      ) {
        setPickupSuccess(
          `Pickup verified & marked complete for Order #${assignment.orderId
            .slice(-6)
            .toUpperCase()}!`
        );
        // Refresh orders from server
        const freshOrders = await getOrders();
        setOrders(freshOrders.orders || []);
      } else {
        setPickupSuccess("Pickup code verified. Confirm handover below.");
      }
    } catch (err: any) {
      console.error("Failed to verify pickup code:", err);
      setPickupError(
        err?.response?.data?.message || "Invalid or unavailable pickup code"
      );
      setVerifiedAssignment(null);
    } finally {
      setPickupLoading(false);
    }
  };

  // Confirm handover for legacy assignments
  const handleConfirmPickup = async () => {
    if (!verifiedAssignment) return;
    setPickupLoading(true);
    setPickupError(null);

    try {
      await confirmPickup(verifiedAssignment.deliveryAssignmentId);
      setPickupSuccess("Handover confirmed successfully!");
      setVerifiedAssignment(null);
      setPickupCode("");
      const freshOrders = await getOrders();
      setOrders(freshOrders.orders || []);
    } catch (err: any) {
      console.error("Failed to confirm pickup:", err);
      setPickupError(
        err?.response?.data?.message || "Failed to confirm pickup handover"
      );
    } finally {
      setPickupLoading(false);
    }
  };

  // Open delivery details modal
  const handleOpenDeliveryDetails = async (
    orderId: string,
    shopOrderId: string
  ) => {
    setSelectedDeliveryOrder({ orderId, shopOrderId });
    setDeliveryDetailsOpen(true);
    setDeliveryDetailsLoading(true);
    setDeliveryDetails(null);
    setModalPickupCode("");
    setModalPickupError(null);
    setModalPickupSuccess(null);

    try {
      const response = await getDeliveryAssignmentDetails(orderId, shopOrderId);
      setDeliveryDetails(response.assignment);
    } catch (error) {
      console.error("Failed to fetch delivery details:", error);
    } finally {
      setDeliveryDetailsLoading(false);
    }
  };

  // In-modal pickup verification
  const handleModalVerifyPickup = async () => {
    if (!deliveryDetails || !selectedDeliveryOrder) return;
    const trimmed = modalPickupCode.trim();
    if (!trimmed) {
      setModalPickupError("Please enter a 6-character pickup code.");
      return;
    }
    if (!/^[0-9a-zA-Z]{6}$/.test(trimmed)) {
      setModalPickupError(
        "Pickup code must be exactly 6 alphanumeric characters (e.g. 7kX9B2)."
      );
      return;
    }

    setModalPickupLoading(true);
    setModalPickupError(null);
    setModalPickupSuccess(null);

    try {
      const assignmentId =
        deliveryDetails.deliveryAssignmentId || deliveryDetails._id;
      const response = await verifyPickupCode(
        trimmed,
        assignmentId,
        selectedDeliveryOrder.shopOrderId
      );

      const assignment = response.assignment;
      if (
        assignment?.assignmentType === "combined" ||
        assignment?.pickupStatus === "pickedUp"
      ) {
        setModalPickupSuccess("Pickup verified & marked complete successfully!");
      } else {
        setModalPickupSuccess("Pickup code verified. Ready for handover.");
      }

      // Reload fresh delivery details for modal
      const refreshed = await getDeliveryAssignmentDetails(
        selectedDeliveryOrder.orderId,
        selectedDeliveryOrder.shopOrderId
      );
      setDeliveryDetails(refreshed.assignment);

      // Refresh orders list
      const freshOrders = await getOrders();
      setOrders(freshOrders.orders || []);
      setModalPickupCode("");
    } catch (err: any) {
      console.error("Failed to verify pickup in modal:", err);
      setModalPickupError(
        err?.response?.data?.message || "Invalid or unavailable pickup code"
      );
    } finally {
      setModalPickupLoading(false);
    }
  };

  // In-modal confirm handover for legacy assignments
  const handleModalConfirmHandover = async () => {
    if (!deliveryDetails) return;
    setModalPickupLoading(true);
    setModalPickupError(null);

    try {
      const assignmentId =
        deliveryDetails.deliveryAssignmentId || deliveryDetails._id;
      await confirmPickup(assignmentId);
      setModalPickupSuccess("Handover confirmed successfully!");

      const refreshed = await getDeliveryAssignmentDetails(
        selectedDeliveryOrder!.orderId,
        selectedDeliveryOrder!.shopOrderId
      );
      setDeliveryDetails(refreshed.assignment);

      const freshOrders = await getOrders();
      setOrders(freshOrders.orders || []);
    } catch (err: any) {
      console.error("Failed to confirm handover in modal:", err);
      setModalPickupError(
        err?.response?.data?.message || "Failed to confirm pickup handover"
      );
    } finally {
      setModalPickupLoading(false);
    }
  };

  // Flat list of all sub-orders for the owner
  const allSubOrders = useMemo(() => {
    return orders.flatMap((order) => {
      return order.shopOrders.map((shopOrder) => ({
        order,
        shopOrder,
        effectiveStatus:
          orderStatuses[shopOrder._id] ?? shopOrder.orderStatus,
      }));
    });
  }, [orders, orderStatuses]);

  // Counts for status tabs
  const activeOrdersCount = useMemo(
    () =>
      allSubOrders.filter(
        (item) =>
          item.effectiveStatus === "placed" ||
          item.effectiveStatus === "preparing"
      ).length,
    [allSubOrders]
  );

  const preparingCount = useMemo(
    () =>
      allSubOrders.filter((item) => item.effectiveStatus === "preparing")
        .length,
    [allSubOrders]
  );

  const outForDeliveryCount = useMemo(
    () =>
      allSubOrders.filter(
        (item) => item.effectiveStatus === "outForDelivery"
      ).length,
    [allSubOrders]
  );

  // Filtered order items based on shop, tab, search, and pickup verification
  const visibleOrderItems = useMemo(() => {
    return allSubOrders.filter(({ order, shopOrder, effectiveStatus }) => {
      // 1. Shop filter
      if (selectedShopId !== "all" && shopOrder.shop._id !== selectedShopId) {
        return false;
      }

      // 2. Verified assignment filter (if active, highlight only matching shop order)
      if (verifiedAssignment) {
        if (
          order._id !== verifiedAssignment.orderId ||
          shopOrder._id !== verifiedAssignment.shopOrderId
        ) {
          return false;
        }
      }

      // 3. Status tab filter
      if (statusTab === "active") {
        if (
          effectiveStatus !== "placed" &&
          effectiveStatus !== "preparing"
        ) {
          return false;
        }
      } else if (statusTab === "preparing") {
        if (effectiveStatus !== "preparing") {
          return false;
        }
      } else if (statusTab === "outForDelivery") {
        if (effectiveStatus !== "outForDelivery") {
          return false;
        }
      }

      // 4. Client-side search (order id or customer name)
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const matchesOrderId = order._id.toLowerCase().includes(query);
        const matchesCustomer = order.user?.name
          ?.toLowerCase()
          .includes(query);
        if (!matchesOrderId && !matchesCustomer) {
          return false;
        }
      }

      return true;
    });
  }, [
    allSubOrders,
    selectedShopId,
    verifiedAssignment,
    statusTab,
    searchQuery,
  ]);

  return (
    <div className="w-full flex-1 bg-[#fbf8ff] text-[#1b1b21] pb-12">
      <div className="w-full px-4 sm:px-6 lg:px-10 py-6 sm:py-8 max-w-7xl mx-auto space-y-6 sm:space-y-8">
        {/* Top Action & Context Header */}
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6 pb-2">
          {/* Left Side Header Group */}
          <div className="space-y-3 max-w-xl">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold tracking-wider text-[#5b4139]/80 uppercase">
                OWNER CONSOLE / ORDERS
              </p>
              <h1 className="text-3xl sm:text-4xl font-serif font-semibold text-[#1b1b21] tracking-tight">
                All Orders
              </h1>
              <p className="text-sm text-[#5b4139] font-normal">
                Manage orders from all your shops
              </p>
            </div>

            {/* Shop Selector Dropdown */}
            <div className="pt-1 flex items-center gap-3">
              <div className="relative inline-block">
                <select
                  value={selectedShopId}
                  onChange={(e) => setSelectedShopId(e.target.value)}
                  className="appearance-none inline-flex items-center gap-2 pl-9 pr-8 py-2 rounded-xl bg-white text-[#1b1b21] text-xs font-semibold border border-[#e4e1ea] shadow-xs hover:bg-[#f5f2fb] transition-colors cursor-pointer"
                >
                  <option value="all">All Shops</option>
                  {shops.map((shop) => (
                    <option key={shop._id} value={shop._id}>
                      {shop.name}
                    </option>
                  ))}
                </select>
                <Store
                  size={15}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5b4139]"
                />
                <ChevronDown
                  size={15}
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5b4139]"
                />
              </div>

              {/* Local Search Input */}
              <div className="relative flex-1 max-w-xs hidden sm:block">
                <Search
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5b4139]"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search by ID or customer..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white text-[#1b1b21] placeholder:text-[#5b4139]/60 text-xs border border-[#e4e1ea] focus:outline-none focus:ring-1 focus:ring-[#ab2f00]"
                />
              </div>
            </div>
          </div>

          {/* Right Side Verification Card (FAST-PASS) */}
          <div className="w-full lg:w-auto min-w-[340px] bg-white rounded-2xl p-4 shadow-sm border border-[#e4e1ea]">
            <div className="flex items-center justify-between gap-4 pb-3">
              <div className="flex items-center gap-2">
                <Shield size={20} className="text-[#ab2f00]" />
                <span className="text-sm font-semibold text-[#1b1b21]">
                  Pickup Code Verification
                </span>
              </div>
              <span className="text-[11px] font-bold text-[#5b4139]/70 tracking-wider uppercase">
                FAST-PASS
              </span>
            </div>

            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                handleVerifyPickupCode();
              }}
            >
              <div className="relative flex-1">
                <input
                  value={pickupCode}
                  onChange={(e) => setPickupCode(e.target.value)}
                  maxLength={6}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  placeholder="Enter 6-char code (e.g. 7kX9B2)"
                  className="w-full px-3.5 py-2 rounded-xl bg-[#f5f2fb] text-[#1b1b21] placeholder:text-[#5b4139]/70 text-xs font-mono focus:outline-none focus:bg-white focus:ring-1 focus:ring-[#ab2f00] border-0"
                  type="text"
                />
              </div>
              <button
                type="submit"
                disabled={pickupLoading || !pickupCode.trim()}
                className="px-4 py-2 rounded-xl bg-[#ab2f00] text-white text-xs font-semibold hover:bg-[#d53e02] transition-colors shadow-sm shrink-0 flex items-center justify-center disabled:opacity-50 cursor-pointer"
              >
                {pickupLoading ? "Finding..." : "Find"}
              </button>
            </form>

            {/* Feedback messages */}
            {pickupError && (
              <p className="mt-2 text-xs font-medium text-[#ba1a1a]">
                {pickupError}
              </p>
            )}
            {pickupSuccess && (
              <div className="mt-2 text-xs font-semibold text-[#1c6938] flex items-center justify-between">
                <span>{pickupSuccess}</span>
                {verifiedAssignment &&
                  verifiedAssignment.assignmentType === "legacy" && (
                    <button
                      type="button"
                      onClick={handleConfirmPickup}
                      className="ml-2 px-3 py-1 rounded-lg bg-[#1c6938] text-white hover:bg-[#15502a] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      Confirm Handover
                    </button>
                  )}
              </div>
            )}
            {verifiedAssignment && (
              <div className="mt-2 pt-2 border-t border-[#eae7ef] flex items-center justify-between text-xs">
                <span className="text-[#5b4139]">
                  Showing Order #{verifiedAssignment.orderId.slice(-6).toUpperCase()}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setVerifiedAssignment(null);
                    setPickupCode("");
                    setPickupSuccess(null);
                  }}
                  className="text-[#ab2f00] hover:underline font-semibold"
                >
                  Clear filter
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Active Filter Ribbon */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-2">
          <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0">
            <button
              type="button"
              onClick={() => setStatusTab("active")}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all shadow-xs cursor-pointer ${
                statusTab === "active"
                  ? "bg-[#1b1b21] text-white"
                  : "bg-white text-[#5b4139] hover:text-[#1b1b21] border border-[#e4e1ea]"
              }`}
            >
              Active Orders ({activeOrdersCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab("preparing")}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all shadow-xs cursor-pointer ${
                statusTab === "preparing"
                  ? "bg-[#1b1b21] text-white"
                  : "bg-white text-[#5b4139] hover:text-[#1b1b21] border border-[#e4e1ea]"
              }`}
            >
              Preparing ({preparingCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab("outForDelivery")}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all shadow-xs cursor-pointer ${
                statusTab === "outForDelivery"
                  ? "bg-[#1b1b21] text-white"
                  : "bg-white text-[#5b4139] hover:text-[#1b1b21] border border-[#e4e1ea]"
              }`}
            >
              Out for Delivery ({outForDeliveryCount})
            </button>
            <button
              type="button"
              onClick={() => setStatusTab("all")}
              className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition-all shadow-xs cursor-pointer ${
                statusTab === "all"
                  ? "bg-[#1b1b21] text-white"
                  : "bg-white text-[#5b4139] hover:text-[#1b1b21] border border-[#e4e1ea]"
              }`}
            >
              All Orders ({allSubOrders.length})
            </button>
          </div>
        </div>

        {/* 2-Column Order Cards Grid */}
        {loading ? (
          <div className="py-16 text-center text-sm text-[#5b4139]">
            Loading orders...
          </div>
        ) : visibleOrderItems.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-2xl bg-[#f5f2fb] border border-dashed border-[#e4beb4]">
            <Utensils size={40} className="text-[#5b4139] mb-2" />
            <h3 className="text-xl font-serif font-semibold text-[#1b1b21]">
              No Orders Found
            </h3>
            <p className="text-sm text-[#5b4139] max-w-sm mt-1">
              There are no orders matching your current filter criteria.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {visibleOrderItems.map(({ order, shopOrder, effectiveStatus }) => {
              const isCombined = order.shopOrders.length > 1;
              const items = shopOrder.items || [];

              return (
                <article
                  key={`${order._id}-${shopOrder._id}`}
                  className="bg-white rounded-xl p-5 sm:p-6 shadow-sm flex flex-col justify-between space-y-5 border border-[#e4e1ea]"
                >
                  <div className="space-y-4">
                    {/* Card Header & Status */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-lg text-[#1b1b21] font-bold tracking-tight">
                            #{order._id.slice(-6).toUpperCase()}
                          </span>
                          <span className="text-xs text-[#5b4139]">
                            •{" "}
                            {new Date(order.createdAt).toLocaleString([], {
                              day: "2-digit",
                              month: "short",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-md bg-[#f5d1fe] text-[#73577d] font-medium">
                            <Layers size={13} />
                            {isCombined
                              ? `Combined Order #${order._id.slice(-6).toUpperCase()} • Shop Portion`
                              : "Direct Restaurant Order"}
                          </span>
                          <span className="text-xs text-[#5b4139] font-semibold bg-[#efecf5] px-2 py-0.5 rounded-md">
                            {shopOrder.shop.name}
                          </span>
                        </div>
                      </div>

                      {/* Status Badge */}
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                          effectiveStatus === "placed"
                            ? "bg-[#ffdbd1] text-[#862300]"
                            : effectiveStatus === "preparing"
                            ? "bg-[#f5d1fe] text-[#73577d]"
                            : effectiveStatus === "outForDelivery"
                            ? "bg-[#a6f4b5] text-[#005226]"
                            : "bg-[#ffdad6] text-[#93000a]"
                        }`}
                      >
                        {effectiveStatus === "placed" && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#ab2f00] animate-pulse" />
                        )}
                        {effectiveStatus === "preparing" && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#71547a] animate-pulse" />
                        )}
                        {effectiveStatus === "outForDelivery" && (
                          <CheckCircle2 size={13} className="text-[#005226]" />
                        )}
                        {formatStatus(effectiveStatus)}
                      </span>
                    </div>

                    {/* Customer Meta */}
                    <div className="p-3.5 rounded-lg bg-[#f5f2fb] flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-[#e4e1ea]">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <User size={18} className="text-[#5b4139]" />
                          <span className="text-sm font-semibold text-[#1b1b21]">
                            {order.user?.name ?? "Customer"}
                          </span>
                        </div>
                        <p className="text-xs text-[#5b4139] pl-6">
                          {order.user?.mobile
                            ? order.user.mobile.length > 5
                              ? `${order.user.mobile.slice(0, 4)} ••••• ${order.user.mobile.slice(-2)}`
                              : order.user.mobile
                            : "No phone provided"}
                        </p>
                      </div>
                      <div className="sm:text-right pl-6 sm:pl-0">
                        <span className="text-[11px] font-semibold text-[#5b4139] uppercase tracking-wider block">
                          Destination
                        </span>
                        <p
                          className="text-xs text-[#5b4139]/90 truncate max-w-[220px]"
                          title={order.deliveryAddress?.text}
                        >
                          {order.deliveryAddress?.text ?? "No address provided"}
                        </p>
                      </div>
                    </div>

                    {/* Food Items Table/List */}
                    <div className="space-y-2.5 pt-1">
                      <div className="flex items-center justify-between text-[#5b4139] text-xs font-semibold uppercase tracking-wider pb-1 border-b border-[#eae7ef]">
                        <span>Selected Dishes</span>
                        <span>Price</span>
                      </div>
                      <div className="space-y-2">
                        {items.map((item, index) => {
                          const imageUrl = getImageUrl(item.image);

                          return (
                            <Fragment key={`${item.name}-${index}`}>
                              <div className="flex items-center justify-between py-1.5">
                                <div className="flex items-center gap-3 min-w-0">
                                  {imageUrl ? (
                                    <img
                                      src={imageUrl}
                                      alt={item.name}
                                      className="w-10 h-10 rounded-lg object-cover shrink-0 shadow-sm border border-[#e4e1ea]"
                                    />
                                  ) : (
                                    <div className="w-10 h-10 rounded-lg bg-[#efecf5] flex items-center justify-center shrink-0 text-[#71547a]">
                                      <Utensils size={16} />
                                    </div>
                                  )}
                                  <span className="w-6 h-6 rounded bg-[#efecf5] flex items-center justify-center text-xs text-[#1b1b21] font-bold shrink-0">
                                    {item.quantity}x
                                  </span>
                                  <span className="text-sm text-[#1b1b21] font-medium truncate">
                                    {item.name}
                                  </span>
                                </div>
                                <span className="text-sm font-medium text-[#1b1b21] shrink-0 pl-2">
                                  ₹{item.price * item.quantity}
                                </span>
                              </div>
                            </Fragment>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Footer / Operational Actions */}
                  <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#f5f2fb]/60 p-3 rounded-lg border border-[#e4e1ea]">
                    <div className="flex flex-col">
                      <span className="text-[11px] font-semibold text-[#5b4139] uppercase tracking-wider">
                        Shop Subtotal
                      </span>
                      <span className="text-xl font-bold text-[#1b1b21]">
                        ₹{shopOrder.itemTotal}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleOpenDeliveryDetails(order._id, shopOrder._id)
                        }
                        className="px-3 py-2 rounded-lg bg-[#efecf5] text-[#1b1b21] text-xs font-semibold hover:bg-[#eae7ef] transition-colors cursor-pointer"
                      >
                        Delivery Info
                      </button>

                      {/* Forward Progression Button */}
                      {effectiveStatus === "placed" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusChange(
                              order._id,
                              shopOrder._id,
                              "preparing"
                            )
                          }
                          className="flex-1 sm:flex-initial px-4 py-2 rounded-lg bg-[#ab2f00] text-white text-xs font-semibold hover:bg-[#d53e02] transition-colors shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Utensils size={15} />
                          <span>Update to Preparing</span>
                        </button>
                      )}

                      {effectiveStatus === "preparing" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleStatusChange(
                              order._id,
                              shopOrder._id,
                              "outForDelivery"
                            )
                          }
                          className="flex-1 sm:flex-initial px-4 py-2 rounded-lg bg-[#ab2f00] text-white text-xs font-semibold hover:bg-[#d53e02] transition-colors shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Bike size={15} />
                          <span>Mark Out for Delivery</span>
                        </button>
                      )}

                      {effectiveStatus === "outForDelivery" && (
                        <div className="px-3 py-2 rounded-lg bg-[#eae7ef] text-[#5b4139] text-xs font-semibold flex items-center gap-1.5">
                          <Check size={16} className="text-[#1c6938]" />
                          <span>Dispatched</span>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Improved 5-Section Delivery Partner Assignment Modal Dialog */}
      <Dialog
        open={deliveryDetailsOpen}
        onOpenChange={setDeliveryDetailsOpen}
      >
        <DialogContent className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl p-6 sm:p-7 shadow-2xl bg-white border border-[#e4e1ea] space-y-6">
          <DialogHeader className="flex flex-row items-center justify-between pb-3 border-b border-[#eae7ef]">
            <div className="flex items-center gap-3">
              <span className="w-10 h-10 rounded-xl bg-[#ffdbd1] flex items-center justify-center text-[#ab2f00] shadow-xs">
                <Bike size={22} />
              </span>
              <div>
                <DialogTitle className="text-xl font-serif font-bold text-[#1b1b21]">
                  Delivery Overview
                </DialogTitle>
                <p className="text-xs text-[#5b4139] mt-0.5">
                  Assignment details for Order #
                  {selectedDeliveryOrder
                    ? selectedDeliveryOrder.orderId.slice(-6).toUpperCase()
                    : ""}
                </p>
              </div>
            </div>
          </DialogHeader>

          {deliveryDetailsLoading ? (
            <div className="py-12 text-center text-sm text-[#5b4139]">
              <div className="inline-block w-6 h-6 border-2 border-[#ab2f00] border-t-transparent rounded-full animate-spin mb-2" />
              <p>Loading real-time delivery assignment details...</p>
            </div>
          ) : !deliveryDetails ? (
            <div className="py-10 text-center text-sm text-[#5b4139]">
              <AlertCircle size={32} className="mx-auto mb-2 text-[#ba1a1a]/70" />
              <p className="font-semibold text-[#1b1b21]">
                No delivery assignment records found
              </p>
              <p className="text-xs mt-1 text-[#5b4139]">
                A delivery assignment has not yet been initialized for this order portion.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {/* SECTION 1: Delivery Assignment Overview */}
              <section className="bg-[#f5f2fb] rounded-xl p-4 border border-[#e4e1ea] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[#5b4139] uppercase tracking-wider">
                    1. Delivery Overview
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                      deliveryDetails.status === "delivered"
                        ? "bg-[#a6f4b5] text-[#005226]"
                        : deliveryDetails.status === "pickedUp"
                        ? "bg-[#e8def8] text-[#4a4458]"
                        : deliveryDetails.status === "accepted" ||
                          deliveryDetails.status === "collecting"
                        ? "bg-[#ffdbd1] text-[#862300]"
                        : "bg-[#efecf5] text-[#5b4139]"
                    }`}
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                    {formatDeliveryStatus(deliveryDetails.status)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                  <div className="space-y-1">
                    <span className="text-[#5b4139]/80 font-medium">
                      Assignment Type
                    </span>
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-[#1b1b21]">
                      {deliveryDetails.assignmentType === "combined" ? (
                        <>
                          <Layers size={15} className="text-[#ab2f00]" />
                          <span>Combined Multi-Restaurant Delivery</span>
                        </>
                      ) : (
                        <>
                          <Store size={15} className="text-[#ab2f00]" />
                          <span>Direct Single-Order Delivery</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[#5b4139]/80 font-medium">
                      Assignment ID
                    </span>
                    <p className="text-sm font-mono font-medium text-[#1b1b21]">
                      #
                      {deliveryDetails.deliveryAssignmentId
                        ? deliveryDetails.deliveryAssignmentId
                            .slice(-8)
                            .toUpperCase()
                        : "N/A"}
                    </p>
                  </div>

                  {deliveryDetails.createdAt && (
                    <div className="space-y-1">
                      <span className="text-[#5b4139]/80 font-medium">
                        Created Timestamp
                      </span>
                      <p className="text-xs font-medium text-[#1b1b21]">
                        {formatTimestamp(deliveryDetails.createdAt)}
                      </p>
                    </div>
                  )}

                  {deliveryDetails.acceptedAt && (
                    <div className="space-y-1">
                      <span className="text-[#5b4139]/80 font-medium">
                        Accepted Timestamp
                      </span>
                      <p className="text-xs font-medium text-[#1b1b21]">
                        {formatTimestamp(deliveryDetails.acceptedAt)}
                      </p>
                    </div>
                  )}
                </div>
              </section>

              {/* SECTION 2: Delivery Partner Information */}
              <section className="bg-white rounded-xl p-4 border border-[#e4e1ea] space-y-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[#5b4139] uppercase tracking-wider">
                    2. Delivery Partner
                  </span>
                  {deliveryDetails.assignedTo && (
                    <span className="text-xs font-semibold text-[#1c6938] flex items-center gap-1">
                      <CheckCircle2 size={13} />
                      <span>Partner Confirmed</span>
                    </span>
                  )}
                </div>

                {deliveryDetails.assignedTo ? (
                  <div className="p-3.5 rounded-xl bg-[#f5f2fb] flex flex-col sm:flex-row sm:items-center justify-between gap-3 border border-[#eae7ef]">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-full bg-[#ab2f00] text-white flex items-center justify-center font-bold text-sm shadow-xs shrink-0">
                        {deliveryDetails.assignedTo.name
                          ? deliveryDetails.assignedTo.name
                              .split(" ")
                              .map((n: string) => n[0])
                              .join("")
                              .slice(0, 2)
                              .toUpperCase()
                          : "DP"}
                      </div>
                      <div>
                        <h4 className="text-sm font-bold text-[#1b1b21]">
                          {deliveryDetails.assignedTo.name}
                        </h4>
                        <p className="text-xs text-[#5b4139] mt-0.5">
                          {deliveryDetails.assignedTo.mobile ||
                            "No direct phone available"}
                        </p>
                        {deliveryDetails.acceptedAt && (
                          <p className="text-[11px] text-[#5b4139]/80 mt-0.5">
                            Accepted:{" "}
                            {formatTimestamp(deliveryDetails.acceptedAt)}
                          </p>
                        )}
                      </div>
                    </div>

                    {deliveryDetails.assignedTo.mobile && (
                      <a
                        href={`tel:${deliveryDetails.assignedTo.mobile}`}
                        className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-[#ab2f00] text-white text-xs font-semibold hover:bg-[#d53e02] transition-colors shadow-xs"
                      >
                        <Phone size={14} />
                        <span>Call Rider</span>
                      </a>
                    )}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-[#f5f2fb] border border-dashed border-[#e4beb4] text-center space-y-1.5">
                    <div className="w-8 h-8 rounded-full bg-[#ffdbd1] text-[#ab2f00] flex items-center justify-center mx-auto">
                      <Clock size={16} />
                    </div>
                    <p className="text-sm font-semibold text-[#1b1b21]">
                      Awaiting Delivery Partner Acceptance
                    </p>
                    <p className="text-xs text-[#5b4139] max-w-md mx-auto">
                      This delivery request has been broadcasted to local riders.
                      Partner details will appear here as soon as accepted.
                    </p>
                    {Array.isArray(deliveryDetails.broadcastedTo) &&
                      deliveryDetails.broadcastedTo.length > 0 && (
                        <p className="text-[11px] font-semibold text-[#73577d] pt-1">
                          📡 Broadcasted to{" "}
                          {deliveryDetails.broadcastedTo.length} nearby delivery
                          partner(s)
                        </p>
                      )}
                  </div>
                )}
              </section>

              {/* SECTION 3: Pickup Information */}
              <section className="bg-white rounded-xl p-4 border border-[#e4e1ea] space-y-3 shadow-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-[#5b4139] uppercase tracking-wider">
                    3. Pickup Route & Progress
                  </span>
                  {deliveryDetails.assignmentType === "combined" &&
                    Array.isArray(deliveryDetails.pickups) && (
                      <span className="text-xs font-medium text-[#5b4139]">
                        {deliveryDetails.pickups.length} Restaurant Stop
                        {deliveryDetails.pickups.length > 1 ? "s" : ""}
                      </span>
                    )}
                </div>

                {deliveryDetails.assignmentType === "combined" &&
                Array.isArray(deliveryDetails.pickups) &&
                deliveryDetails.pickups.length > 0 ? (
                  <div className="space-y-2.5">
                    {deliveryDetails.pickups.map(
                      (pickup: any, index: number) => {
                        const isCurrent =
                          pickup.isCurrentShop ||
                          pickup.shopOrderId ===
                            selectedDeliveryOrder?.shopOrderId;
                        const isPickedUp = pickup.status === "pickedUp";

                        return (
                          <div
                            key={pickup.shopOrderId || index}
                            className={`p-3 rounded-xl border transition-all ${
                              isCurrent
                                ? "bg-[#ffdbd1]/20 border-[#ab2f00]/40"
                                : "bg-[#f5f2fb] border-[#e4e1ea]"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="space-y-1">
                                <div className="flex items-center gap-2">
                                  <span className="w-5 h-5 rounded-full bg-[#1b1b21] text-white flex items-center justify-center text-[10px] font-bold shrink-0">
                                    {pickup.sequence !== undefined
                                      ? pickup.sequence + 1
                                      : index + 1}
                                  </span>
                                  <span className="text-xs font-bold text-[#1b1b21]">
                                    {pickup.shopName || "Restaurant Stop"}
                                  </span>
                                  {isCurrent && (
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#ab2f00] text-white">
                                      Your Restaurant
                                    </span>
                                  )}
                                </div>
                                {pickup.shopAddress && (
                                  <p className="text-xs text-[#5b4139] pl-7 flex items-center gap-1">
                                    <MapPin size={12} className="shrink-0" />
                                    <span className="truncate max-w-[280px]">
                                      {pickup.shopAddress}
                                    </span>
                                  </p>
                                )}
                              </div>

                              <div className="text-right shrink-0">
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                                    isPickedUp
                                      ? "bg-[#a6f4b5] text-[#005226]"
                                      : "bg-[#ffdbd1] text-[#862300]"
                                  }`}
                                >
                                  {isPickedUp ? (
                                    <>
                                      <CheckCircle2 size={12} />
                                      <span>Picked Up</span>
                                    </>
                                  ) : (
                                    <>
                                      <Clock size={12} />
                                      <span>Pending Pickup</span>
                                    </>
                                  )}
                                </span>
                                {pickup.pickedUpAt && (
                                  <p className="text-[10px] text-[#5b4139] mt-0.5">
                                    {formatTimestamp(pickup.pickedUpAt)}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      }
                    )}
                  </div>
                ) : (
                  /* Legacy single pickup view */
                  <div className="p-3.5 rounded-xl bg-[#f5f2fb] border border-[#e4e1ea] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1b1b21]">
                        {deliveryDetails.shop?.name || "Restaurant"}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold ${
                          deliveryDetails.status === "pickedUp" ||
                          deliveryDetails.status === "delivered"
                            ? "bg-[#a6f4b5] text-[#005226]"
                            : "bg-[#ffdbd1] text-[#862300]"
                        }`}
                      >
                        {deliveryDetails.status === "pickedUp" ||
                        deliveryDetails.status === "delivered"
                          ? "Handover Completed"
                          : "Awaiting Handover"}
                      </span>
                    </div>
                    {deliveryDetails.shop?.address && (
                      <p className="text-xs text-[#5b4139] flex items-center gap-1">
                        <MapPin size={12} className="shrink-0" />
                        <span>{deliveryDetails.shop.address}</span>
                      </p>
                    )}
                    {deliveryDetails.pickedUpAt && (
                      <p className="text-[11px] text-[#5b4139] pt-1">
                        Handover Time:{" "}
                        {formatTimestamp(deliveryDetails.pickedUpAt)}
                      </p>
                    )}
                  </div>
                )}

                {/* In-Modal Pickup Verification (Convenience verification for assigned rider) */}
                {(deliveryDetails.status === "accepted" ||
                  deliveryDetails.status === "collecting") &&
                  deliveryDetails.pickupStatus !== "pickedUp" && (
                    <div className="mt-3 p-3.5 rounded-xl bg-[#ffdbd1]/30 border border-[#ab2f00]/30 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <Shield size={16} className="text-[#ab2f00]" />
                          <span className="text-xs font-bold text-[#1b1b21]">
                            Verify Rider Pickup Code
                          </span>
                        </div>
                        <span className="text-[10px] font-bold text-[#5b4139] tracking-wider uppercase">
                          6-Char Alphanumeric
                        </span>
                      </div>
                      <p className="text-xs text-[#5b4139]">
                        Ask the assigned delivery partner for their 6-character
                        pickup code to confirm food handover.
                      </p>
                      <div className="flex items-center gap-2 pt-1">
                        <input
                          type="text"
                          value={modalPickupCode}
                          onChange={(e) => setModalPickupCode(e.target.value)}
                          maxLength={6}
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="e.g. 7kX9B2"
                          className="flex-1 px-3 py-2 rounded-xl bg-white text-[#1b1b21] placeholder:text-[#5b4139]/60 text-xs font-mono border border-[#e4e1ea] focus:outline-none focus:ring-1 focus:ring-[#ab2f00]"
                        />
                        <button
                          type="button"
                          disabled={
                            modalPickupLoading || !modalPickupCode.trim()
                          }
                          onClick={handleModalVerifyPickup}
                          className="px-4 py-2 rounded-xl bg-[#ab2f00] text-white text-xs font-semibold hover:bg-[#d53e02] transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                        >
                          {modalPickupLoading
                            ? "Verifying..."
                            : "Verify Handover"}
                        </button>
                      </div>
                      {modalPickupError && (
                        <p className="text-xs font-medium text-[#ba1a1a]">
                          {modalPickupError}
                        </p>
                      )}
                      {modalPickupSuccess && (
                        <div className="text-xs font-semibold text-[#1c6938] flex items-center justify-between">
                          <span>{modalPickupSuccess}</span>
                          {deliveryDetails.assignmentType === "legacy" && (
                            <button
                              type="button"
                              onClick={handleModalConfirmHandover}
                              className="px-2.5 py-1 rounded-lg bg-[#1c6938] text-white text-xs hover:bg-[#15502a] transition-colors cursor-pointer"
                            >
                              Confirm Handover
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
              </section>

              {/* SECTION 4: Customer Destination Information */}
              <section className="bg-white rounded-xl p-4 border border-[#e4e1ea] space-y-3 shadow-xs">
                <span className="text-[11px] font-bold text-[#5b4139] uppercase tracking-wider block">
                  4. Customer Destination
                </span>

                <div className="p-3.5 rounded-xl bg-[#f5f2fb] border border-[#e4e1ea] space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <User size={16} className="text-[#5b4139]" />
                      <span className="text-sm font-bold text-[#1b1b21]">
                        {deliveryDetails.customer?.name || "Customer"}
                      </span>
                    </div>
                    {deliveryDetails.customer?.mobile && (
                      <span className="text-xs text-[#5b4139]">
                        {deliveryDetails.customer.mobile.length > 5
                          ? `${deliveryDetails.customer.mobile.slice(
                              0,
                              4
                            )} ••••• ${deliveryDetails.customer.mobile.slice(-2)}`
                          : deliveryDetails.customer.mobile}
                      </span>
                    )}
                  </div>

                  <div className="flex items-start gap-2 pt-1 border-t border-[#eae7ef]">
                    <MapPin size={15} className="text-[#ab2f00] shrink-0 mt-0.5" />
                    <p className="text-xs text-[#5b4139] leading-relaxed">
                      {deliveryDetails.deliveryAddress?.text ||
                        "No address provided"}
                    </p>
                  </div>

                  {deliveryDetails.deliveredAt && (
                    <div className="pt-1 text-xs text-[#1c6938] font-semibold flex items-center gap-1.5">
                      <CheckCircle2 size={13} />
                      <span>
                        Delivered successfully at{" "}
                        {formatTimestamp(deliveryDetails.deliveredAt)}
                      </span>
                    </div>
                  )}
                </div>
              </section>

              {/* SECTION 5: Delivery Progress / Journey Stepper */}
              <section className="bg-white rounded-xl p-4 border border-[#e4e1ea] space-y-3 shadow-xs">
                <span className="text-[11px] font-bold text-[#5b4139] uppercase tracking-wider block">
                  5. Delivery Journey Progress
                </span>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {[
                    {
                      key: "created" as const,
                      label: "Order Created",
                      time: deliveryDetails.createdAt,
                    },
                    {
                      key: "accepted" as const,
                      label: "Partner Assigned",
                      time: deliveryDetails.acceptedAt,
                    },
                    {
                      key: "pickedUp" as const,
                      label: "Picked Up",
                      time: deliveryDetails.pickedUpAt,
                    },
                    {
                      key: "delivered" as const,
                      label: "Delivered",
                      time: deliveryDetails.deliveredAt,
                    },
                  ].map((step, idx) => {
                    const { done, active } = getStepStatus(
                      step.key,
                      deliveryDetails.status
                    );
                    return (
                      <div
                        key={step.key}
                        className={`p-3 rounded-xl border flex flex-col justify-between text-center transition-all ${
                          done
                            ? "bg-[#f5f2fb] border-[#1c6938]/30"
                            : active
                            ? "bg-[#ffdbd1]/30 border-[#ab2f00]"
                            : "bg-[#fbf8ff] border-[#e4e1ea] opacity-60"
                        }`}
                      >
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-[#5b4139] uppercase tracking-wider">
                            Step {idx + 1}
                          </span>
                          <p
                            className={`text-xs font-bold ${
                              done
                                ? "text-[#1c6938]"
                                : active
                                ? "text-[#ab2f00]"
                                : "text-[#5b4139]"
                            }`}
                          >
                            {step.label}
                          </p>
                        </div>
                        <div className="pt-2 text-[10px] text-[#5b4139]">
                          {step.time ? formatTimestamp(step.time) : "—"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>
          )}

          <div className="pt-2 flex justify-end border-t border-[#eae7ef]">
            <button
              type="button"
              onClick={() => setDeliveryDetailsOpen(false)}
              className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-[#efecf5] text-[#1b1b21] text-xs font-semibold hover:bg-[#eae7ef] transition-colors cursor-pointer"
            >
              Close Details
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
