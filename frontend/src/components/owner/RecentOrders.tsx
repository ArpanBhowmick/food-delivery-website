import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Loader2, PackageOpen } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import useOrderApi from "@/hook/useOrderApi";

const POLL_INTERVAL_MS = 30_000;

const ORDERS_PER_PAGE = 5;
const ORDERS_PER_BATCH = 50;
const FRONTEND_PAGES_PER_BATCH = ORDERS_PER_BATCH / ORDERS_PER_PAGE;
const MAX_INLINE_ITEMS = 3;
const MAX_INLINE_CHARACTERS = 44;

// Shape of the order data returned by GET /order/shop/:shopId/orders.
interface RecentShopOrderItem {
  name?: string;
  quantity?: number;
}

interface RecentShopOrder {
  _id?: string;
  shop?: { _id?: string; name?: string } | null;
  items?: RecentShopOrderItem[];
  itemTotal?: number;
  orderStatus?: string;
}

interface RecentOrder {
  _id?: string;
  user?: {
    name?: string;
    mobile?: string;
  } | null;
  createdAt?: string;
  shopOrders?: RecentShopOrder[];
}

interface RecentOrderDisplayItem {
  name: string;
  quantity: number;
}

// A flattened, display-ready row for one shop order.
interface RecentOrderRow {
  key: string;
  orderReference: string;
  customer: string;
  customerMobile: string;
  items: RecentOrderDisplayItem[];
  date: string;
  status: string;
  statusRaw: string;
  total: number | null;
}

interface RecentOrdersProps {
  shopId: string;
}

// Convert a status value into readable text.
const formatStatus = (status?: string) => {
  if (!status) return "Unknown";
  if (status === "outForDelivery") return "Out for Delivery";
  return status.charAt(0).toUpperCase() + status.slice(1);
};

// Format an order's creation date safely.
const formatOrderDate = (value?: string) => {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString([], {
    day: "2-digit",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
};

// Normalize shop order item snapshots while preserving quantities.
const normalizeOrderItems = (
  items?: RecentShopOrderItem[],
): RecentOrderDisplayItem[] => {
  if (!Array.isArray(items) || items.length === 0) return [];

  return items.map((item) => ({
    name:
      typeof item.name === "string" && item.name.trim()
        ? item.name.trim()
        : "Item",
    quantity:
      typeof item.quantity === "number" && item.quantity > 0
        ? item.quantity
        : 1,
  }));
};

const formatOrderItemLabel = (item: RecentOrderDisplayItem) =>
  `${item.quantity}x ${item.name}`;

// Keep collapsed preview items within the horizontal inline budget.
const getCollapsedPreviewItems = (items: RecentOrderDisplayItem[]) => {
  if (items.length <= 1) return items;

  const visible: RecentOrderDisplayItem[] = [];
  let totalChars = 0;

  for (const item of items) {
    if (visible.length >= MAX_INLINE_ITEMS) break;

    const labelLength = formatOrderItemLabel(item).length;
    const separatorLength = visible.length > 0 ? 3 : 0;

    if (
      visible.length > 0 &&
      totalChars + separatorLength + labelLength > MAX_INLINE_CHARACTERS
    ) {
      break;
    }

    visible.push(item);
    totalChars += separatorLength + labelLength;
  }

  return visible;
};

// Match OwnerOrders status badge palette and explicitly support delivered.
const getStatusBadgeClass = (status?: string) => {
  switch (status) {
    case "placed":
      return "bg-[#ffdbd1] text-[#862300]";
    case "preparing":
      return "bg-[#f5d1fe] text-[#73577d]";
    case "outForDelivery":
      return "bg-[#a6f4b5] text-[#005226]";
    case "delivered":
      return "bg-[#a6f4b5] text-[#005226]";
    case "cancelled":
      return "bg-[#ffdad6] text-[#93000a]";
    default:
      return "bg-[#efecf5] text-[#5b4139]";
  }
};

const renderStatusIndicator = (status?: string) => {
  if (status === "placed") {
    return (
      <span
        className="h-1.5 w-1.5 rounded-full bg-[#ab2f00] animate-pulse"
        aria-hidden="true"
      />
    );
  }

  if (status === "preparing") {
    return (
      <span
        className="h-1.5 w-1.5 rounded-full bg-[#71547a] animate-pulse"
        aria-hidden="true"
      />
    );
  }

  if (status === "outForDelivery") {
    return (
      <CheckCircle2
        size={13}
        className="shrink-0 text-[#005226]"
        aria-hidden="true"
      />
    );
  }

  return null;
};

const RecentOrders = ({ shopId }: RecentOrdersProps) => {
  const { getShopOrders } = useOrderApi();

  // Backend batches of 50 shop orders, cached per shop and batch number.
  const [batches, setBatches] = useState<
    Record<string, Record<number, RecentOrderRow[]>>
  >({});
  const [totalOrdersByShop, setTotalOrdersByShop] = useState<
    Record<string, number>
  >({});

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Page number is stored together with the shop it was chosen for, so
  // switching shops starts back at page 1 without an effect.
  const [pageSelection, setPageSelection] = useState({ shopId, page: 1 });

  // Track which order rows have their full item list expanded.
  const [expandedOrderKeys, setExpandedOrderKeys] = useState<
    Record<string, boolean>
  >({});

  // Keep the latest getShopOrders available without re-running the fetch effect.
  const getShopOrdersRef = useRef(getShopOrders);

  // Mirror of the batches state so the fetch effect can read the cache
  // without listing batches as a dependency.
  const batchesRef = useRef(batches);

  // One entry per shop + backend batch currently being requested.
  const inFlightRef = useRef(new Set<string>());

  // Set by "Try again" so the retry fetches even if the batch is cached.
  const forceReloadRef = useRef(false);

  useEffect(() => {
    getShopOrdersRef.current = getShopOrders;
  }, [getShopOrders]);

  useEffect(() => {
    batchesRef.current = batches;
  }, [batches]);

  // Total pages always come from the backend count, never from the rows
  // of the currently cached batch.
  const totalOrders = totalOrdersByShop[shopId] ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalOrders / ORDERS_PER_PAGE));

  const requestedPage = pageSelection.shopId === shopId ? pageSelection.page : 1;
  const currentPage = Math.min(Math.max(requestedPage, 1), totalPages);

  // Frontend pages 1-10 come from backend batch 1, page 11 from batch 2, etc.
  const currentBatch =
    Math.floor((currentPage - 1) / FRONTEND_PAGES_PER_BATCH) + 1;

  const localPage = ((currentPage - 1) % FRONTEND_PAGES_PER_BATCH) + 1;

  useEffect(() => {
    let active = true;
    const inFlight = inFlightRef.current;
    const inFlightKey = `${shopId}:${currentBatch}`;
    const forceReload = forceReloadRef.current;
    forceReloadRef.current = false;

    const fetchBatch = async (isPoll: boolean) => {
      if (inFlight.has(inFlightKey)) return;

      const cached =
        batchesRef.current[shopId]?.[currentBatch] !== undefined;

      // Navigate to an already cached batch: render it without a request.
      // Polls and retries always go to the server for the current batch.
      if (!isPoll && !forceReload && cached) return;

      inFlight.add(inFlightKey);

      try {
        const response = await getShopOrdersRef.current(
          shopId,
          currentBatch,
          ORDERS_PER_BATCH,
        );

        if (!active) return;

        const list = Array.isArray(response?.orders)
          ? (response.orders as RecentOrder[])
          : [];

        // One row per shop order, newest first. The backend already scopes
        // the records to this owner and shop; the filter is a safety net.
        const nextRows: RecentOrderRow[] = [];

        for (const order of list) {
          const mobile =
            typeof order.user?.mobile === "string" && order.user.mobile.trim()
              ? order.user.mobile.trim()
              : "N/A";

          for (const shopOrder of order.shopOrders ?? []) {
            if (shopOrder?.shop?._id !== shopId) continue;

            nextRows.push({
              key: `${order._id}-${shopOrder._id}`,
              orderReference: `#${(order._id ?? "").slice(-6)}`,
              customer: order.user?.name || "Unknown",
              customerMobile: mobile,
              items: normalizeOrderItems(shopOrder.items),
              date: formatOrderDate(order.createdAt),
              status: formatStatus(shopOrder.orderStatus),
              statusRaw: shopOrder.orderStatus ?? "",
              total:
                typeof shopOrder.itemTotal === "number"
                  ? shopOrder.itemTotal
                  : null,
            });
          }
        }

        setBatches((prev) => ({
          ...prev,
          [shopId]: { ...prev[shopId], [currentBatch]: nextRows },
        }));

        setTotalOrdersByShop((prev) => ({
          ...prev,
          [shopId]:
            typeof response?.pagination?.totalOrders === "number"
              ? response.pagination.totalOrders
              : (prev[shopId] ?? 0),
        }));

        setError(false);
      } catch (err) {
        console.error("Failed to fetch recent orders:", err);

        if (active) setError(true);
      } finally {
        inFlight.delete(inFlightKey);

        if (active) setLoading(false);
      }
    };

    fetchBatch(false);

    const intervalId = setInterval(() => {
      fetchBatch(true);
    }, POLL_INTERVAL_MS);

    return () => {
      active = false;
      clearInterval(intervalId);

      // Release the in-flight key so a remounted effect (StrictMode in
      // development) can fetch the same batch instead of waiting for a poll.
      inFlight.delete(inFlightKey);
    };
  }, [shopId, currentBatch, reloadKey]);

  const handleRetry = () => {
    setError(false);
    setLoading(true);
    forceReloadRef.current = true;
    setReloadKey((key) => key + 1);
  };

  const changePage = (page: number) => {
    setPageSelection({
      shopId,
      page: Math.min(Math.max(page, 1), totalPages),
    });
  };

  const toggleOrderItems = (orderKey: string) => {
    setExpandedOrderKeys((prev) => ({
      ...prev,
      [orderKey]: !prev[orderKey],
    }));
  };

  const renderBody = () => {
    const batchRows = batches[shopId]?.[currentBatch];

    if (error) {
      return (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#ffdad6]/60 text-[#ba1a1a]">
            <AlertCircle className="h-6 w-6" />
          </div>
          <p className="mt-4 font-serif text-lg font-semibold text-[#1b1b21]">
            Couldn&apos;t load recent orders
          </p>
          <p className="mt-1 text-sm text-[#5b4139]">
            Something went wrong while fetching orders for this shop.
          </p>
          <Button
            type="button"
            onClick={handleRetry}
            className="mt-5 h-9 rounded-xl bg-[#ab2f00] px-4 text-sm font-semibold text-white hover:bg-[#d53e02] cursor-pointer"
          >
            Try again
          </Button>
        </div>
      );
    }

    // An uncached batch means a request is about to run (or is running).
    if (loading || batchRows === undefined) {
      return (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center text-[#5b4139]">
          <Loader2 className="h-7 w-7 animate-spin text-[#ab2f00]" />
          <p className="mt-3 text-sm font-medium">Loading recent orders...</p>
        </div>
      );
    }

    if (batchRows.length === 0) {
      return (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#f5f2fb] text-[#71547a]">
            <PackageOpen className="h-6 w-6" />
          </div>
          <p className="mt-4 font-serif text-lg font-semibold text-[#1b1b21]">
            No orders yet
          </p>
          <p className="mt-1 text-sm text-[#5b4139]">
            Recent orders for this shop will appear here.
          </p>
        </div>
      );
    }

    const pageStart = (localPage - 1) * ORDERS_PER_PAGE;
    const visibleRows = batchRows.slice(pageStart, pageStart + ORDERS_PER_PAGE);

    return (
      <div className="overflow-x-auto">
        <Table className="min-w-[760px]">
          <TableHeader>
            <TableRow className="border-b border-[#e4e1ea] bg-[#f5f2fb]/60 hover:bg-[#f5f2fb]/60">
              <TableHead className="h-12 pl-6 text-[11px] font-semibold uppercase tracking-wider text-[#71547a]">
                Order #
              </TableHead>
              <TableHead className="h-12 text-[11px] font-semibold uppercase tracking-wider text-[#71547a]">
                Customer
              </TableHead>
              <TableHead className="h-12 text-[11px] font-semibold uppercase tracking-wider text-[#71547a]">
                Items Ordered
              </TableHead>
              <TableHead className="h-12 text-[11px] font-semibold uppercase tracking-wider text-[#71547a]">
                Date &amp; Time
              </TableHead>
              <TableHead className="h-12 text-[11px] font-semibold uppercase tracking-wider text-[#71547a]">
                Status
              </TableHead>
              <TableHead className="h-12 pr-6 text-right text-[11px] font-semibold uppercase tracking-wider text-[#71547a]">
                Total
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visibleRows.map((order) => {
              const isExpanded = Boolean(expandedOrderKeys[order.key]);
              const previewItems = getCollapsedPreviewItems(order.items);
              const hiddenCount = order.items.length - previewItems.length;

              return (
                <TableRow
                  key={order.key}
                  className="border-b border-[#eae7ef] transition-colors hover:bg-[#fbf8ff]"
                >
                  <TableCell className="py-4 pl-6 align-top font-semibold text-[#ab2f00]">
                    {order.orderReference}
                  </TableCell>
                  <TableCell className="py-4 align-top">
                    <div className="flex flex-col">
                      <span className="font-medium text-[#1b1b21]">
                        {order.customer}
                      </span>
                      <span className="mt-0.5 text-xs text-[#5b4139]/80">
                        {order.customerMobile}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="min-w-[260px] max-w-[380px] whitespace-normal py-4 align-top text-sm text-[#5b4139]">
                    {order.items.length === 0 ? (
                      <span className="text-[#5b4139]/80">No items</span>
                    ) : isExpanded ? (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 leading-relaxed">
                          {order.items.map((item, index) => (
                            <span
                              key={`${item.name}-${index}`}
                              className="inline-flex items-center"
                            >
                              {index > 0 && (
                                <span
                                  className="mr-1.5 text-[#dbd9e1]"
                                  aria-hidden="true"
                                >
                                  ·
                                </span>
                              )}
                              <span>{formatOrderItemLabel(item)}</span>
                            </span>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => toggleOrderItems(order.key)}
                          aria-expanded={true}
                          className="text-xs font-semibold text-[#ab2f00] hover:underline cursor-pointer"
                        >
                          Show less
                        </button>
                      </div>
                    ) : (
                      <div className="flex min-w-0 items-center gap-2">
                        <div
                          className="min-w-0 truncate"
                          title={order.items
                            .map(formatOrderItemLabel)
                            .join(" · ")}
                        >
                          {previewItems.map((item, index) => (
                            <span key={`${item.name}-${index}`}>
                              {index > 0 && (
                                <span
                                  className="mx-1.5 text-[#dbd9e1]"
                                  aria-hidden="true"
                                >
                                  ·
                                </span>
                              )}
                              {formatOrderItemLabel(item)}
                            </span>
                          ))}
                        </div>

                        {hiddenCount > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleOrderItems(order.key)}
                            aria-expanded={false}
                            className="shrink-0 text-xs font-semibold text-[#ab2f00] hover:underline cursor-pointer"
                          >
                            View more (+{hiddenCount})
                          </button>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="py-4 align-top text-sm text-[#5b4139]">
                    {order.date}
                  </TableCell>
                  <TableCell className="py-4 align-top">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap ${getStatusBadgeClass(
                        order.statusRaw,
                      )}`}
                    >
                      {renderStatusIndicator(order.statusRaw)}
                      {order.status}
                    </span>
                  </TableCell>
                  <TableCell className="py-4 pr-6 align-top text-right font-semibold text-[#1b1b21]">
                    {order.total === null ? "—" : `₹${order.total}`}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    );
  };

  const renderPagination = () => {
    const batchRows = batches[shopId]?.[currentBatch];

    if (loading || error || batchRows === undefined || totalOrders === 0) {
      return null;
    }

    const paginationButtonClass =
      "h-9 rounded-xl border border-[#e4e1ea] bg-white px-3 text-sm font-semibold text-[#1b1b21] transition-colors hover:bg-[#f5f2fb] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer";

    return (
      <div className="flex flex-col gap-3 border-t border-[#eae7ef] px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-[#5b4139]">
          Showing page <span className="font-semibold text-[#1b1b21]">{currentPage}</span> of{" "}
          <span className="font-semibold text-[#1b1b21]">{totalPages}</span>
          <span className="text-[#dbd9e1]"> · </span>
          <span className="font-medium">{totalOrders}</span> order{totalOrders === 1 ? "" : "s"}
        </p>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => changePage(currentPage - 1)}
            disabled={currentPage === 1}
            className={paginationButtonClass}
          >
            <ChevronLeft className="h-4 w-4" />
            Previous
          </Button>

          <Button
            type="button"
            variant="outline"
            onClick={() => changePage(currentPage + 1)}
            disabled={currentPage === totalPages}
            className={paginationButtonClass}
          >
            Next
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    );
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-[#e4e1ea] bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-[#eae7ef] px-6 py-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#71547a]">
            Order Activity
          </p>
          <h2 className="mt-1 font-serif text-2xl font-semibold tracking-tight text-[#1b1b21]">
            Recent Orders
          </h2>
          <p className="mt-1 text-sm text-[#5b4139]">
            Live order status for this establishment.
          </p>
        </div>

        <Button
          asChild
          variant="outline"
          className="h-9 rounded-xl border-[#e4e1ea] bg-[#fbf8ff] px-4 text-xs font-semibold text-[#1b1b21] hover:bg-[#f5f2fb] hover:text-[#1b1b21] cursor-pointer"
        >
          <Link to="/owner/orders">View All Orders</Link>
        </Button>
      </div>

      {renderBody()}
      {renderPagination()}
    </section>
  );
};

export default RecentOrders;
