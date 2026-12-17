import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  Building2,
  ChefHat,
  MapPin,
  Pencil,
  Plus,
  Search,
  SearchX,
  Store,
  Trash2,
} from "lucide-react";
import axios from "axios";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import type { AppDispatch, RootState } from "@/store/store";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import RecentOrders from "./RecentOrders";
import { AddFirstItem } from "./AddFirstItem";
import ItemCard from "./ItemCard";
import { useItemApi } from "@/hook/useItemApi";
import { useShopApi } from "@/hook/useShopApi";
import { clearItems, setItems } from "@/store/ItemSlice";
import { deactivateShop, removeShop } from "@/store/shopSlice";

export default function ShopDetails() {
  const [loadingItems, setLoadingItems] = useState(true);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleteMessage, setDeleteMessage] = useState<string | null>(null);
  const [heroImageError, setHeroImageError] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("all");

  const dispatch = useDispatch<AppDispatch>();
  const navigate = useNavigate();

  const { getItemsByShop } = useItemApi();
  const { deleteShop } = useShopApi();

  const { shopId } = useParams();

  const shop = useSelector((state: RootState) =>
    state.shop.shops.find((shop) => shop._id === shopId),
  );

  const items = useSelector((state: RootState) => state.item.items);

  useEffect(() => {
    const fetchItems = async () => {
      if (!shopId) return;

      try {
        const response = await getItemsByShop(shopId);

        dispatch(setItems(response.items));
      } catch (error) {
        console.log(error);
      } finally {
        setLoadingItems(false);
      }
    };

    if (items.length === 0) {
      fetchItems();
    } else {
      setLoadingItems(false);
    }
  }, [shopId, items.length, dispatch]);

  useEffect(() => {
    return () => {
      dispatch(clearItems());
    };
  }, [dispatch]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();

    for (const item of items) {
      if (!item.category) continue;
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }

    return Array.from(counts.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, count]) => ({ name, count }));
  }, [items]);

  const filteredItems = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    return items.filter((item) => {
      const matchesCategory =
        selectedCategory === "all" || item.category === selectedCategory;

      if (!matchesCategory) return false;
      if (!query) return true;

      const name = item.name?.toLowerCase() ?? "";
      const description = item.description?.toLowerCase() ?? "";
      const category = item.category?.toLowerCase() ?? "";

      return (
        name.includes(query) ||
        description.includes(query) ||
        category.includes(query)
      );
    });
  }, [items, searchTerm, selectedCategory]);

  if (loadingItems) {
    return (
      <div className="-m-4 min-h-[calc(100%+2rem)] bg-[#fbf8ff] pb-12 sm:-m-6 sm:min-h-[calc(100%+3rem)] lg:-m-8 lg:min-h-[calc(100%+4rem)]">
        <div className="animate-pulse">
          <div className="h-12 border-b border-[#e4e1ea] bg-[#f5f2fb]" />
          <div className="h-72 w-full bg-[#efecf5] lg:h-80" />
          <div className="mx-auto max-w-7xl space-y-6 px-4 pt-6 sm:px-6 lg:px-8">
            <div className="h-24 rounded-2xl bg-[#f5f2fb]" />
            <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
              <div className="h-80 rounded-2xl bg-[#f5f2fb]" />
              <div className="h-80 rounded-2xl bg-[#f5f2fb]" />
              <div className="h-80 rounded-2xl bg-[#f5f2fb]" />
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!shop) {
    return (
      <div className="-m-4 min-h-[calc(100%+2rem)] bg-[#fbf8ff] px-4 py-8 sm:-m-6 sm:min-h-[calc(100%+3rem)] sm:px-6 lg:-m-8 lg:min-h-[calc(100%+4rem)] lg:px-8">
        <div className="mx-auto max-w-3xl rounded-2xl border border-[#e4e1ea] bg-white p-10 text-center shadow-sm">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#f5f2fb] text-[#71547a]">
            <Store className="h-7 w-7" />
          </div>
          <h1 className="mt-4 font-serif text-2xl font-semibold text-[#1b1b21]">
            Shop not found
          </h1>
          <p className="mt-2 text-sm text-[#5b4139]">
            The shop you&apos;re looking for isn&apos;t available in your current session.
          </p>
          <Button
            asChild
            className="mt-6 h-10 rounded-xl bg-[#ab2f00] px-5 text-sm font-semibold text-white hover:bg-[#d53e02] cursor-pointer"
          >
            <Link to="/owner">Back to All Shops</Link>
          </Button>
        </div>
      </div>
    );
  }

  const handleConfirmDelete = async () => {
    if (isDeleting) return;

    setIsDeleting(true);
    setDeleteError(null);

    try {
      const response = await deleteShop(shop._id);

      setDeleteMessage(response.message);

      if (response.action === "deactivated") {
        setDeleteMessage(response.message);
        dispatch(deactivateShop(shop._id));
        setDeleteDialogOpen(false);

        return;
      }

      setDeleteDialogOpen(false);
      dispatch(removeShop(shop._id));
      navigate("/owner");
    } catch (error) {
      // Keep the dialog open so the owner can read the reason and retry.
      setDeleteError(
        axios.isAxiosError(error)
          ? (error.response?.data?.message ?? "Failed to delete shop")
          : "Failed to delete shop",
      );
    } finally {
      setIsDeleting(false);
    }
  };

  const hasMenuItems = items.length > 0;
  const hasFilteredItems = filteredItems.length > 0;
  const showFilterEmpty = hasMenuItems && !hasFilteredItems;
  const shopImageUrl = shop.image?.url;
  const locationLabel = [shop.city, shop.state].filter(Boolean).join(", ");

  return (
    <div className="-m-4 min-h-[calc(100%+2rem)] bg-[#fbf8ff] pb-12 text-[#1b1b21] sm:-m-6 sm:min-h-[calc(100%+3rem)] lg:-m-8 lg:min-h-[calc(100%+4rem)]">
      {/* Compact Top Utility Bar (Stitch-aligned, flush below shared OwnerNavbar) */}
      <div className="border-b border-[#e4e1ea] bg-[#f5f2fb] px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <Link
              to="/owner"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#71547a] transition-colors hover:text-[#ab2f00]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" />
              Back to All Shops
            </Link>

            <span className="text-[#dbd9e1]" aria-hidden="true">
              |
            </span>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#71547a]">
              <span>Owner Console</span>
              <span className="text-[#dbd9e1]">/</span>
              <span>Establishments</span>
              <span className="text-[#dbd9e1]">/</span>
              <span className="text-[#ab2f00]">Shop Details</span>
            </div>

            <span className="hidden text-[#dbd9e1] sm:inline" aria-hidden="true">
              |
            </span>

            <span className="inline-flex min-w-0 items-center gap-1.5 break-all font-mono text-xs font-bold text-[#1b1b21]">
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-[#1c6938]"
                aria-hidden="true"
              />
              SHOP ID · {shop._id}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              asChild
              variant="outline"
              className="h-9 rounded-xl border-[#e4e1ea] bg-white px-3.5 text-xs font-semibold text-[#1b1b21] shadow-xs hover:bg-[#efecf5] cursor-pointer"
            >
              <Link to={`/owner/shop/edit/${shop._id}`}>
                <Pencil className="h-3.5 w-3.5" />
                Edit Details
              </Link>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeleteError(null);
                setDeleteDialogOpen(true);
              }}
              aria-label={`Delete ${shop.name}`}
              className="h-9 rounded-xl border-[#ffdad6] bg-[#ffdad6]/50 px-3.5 text-xs font-semibold text-[#93000a] shadow-xs hover:bg-[#ffdad6] cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Shop
            </Button>
            <Button
              asChild
              className="h-9 rounded-xl bg-[#ab2f00] px-4 text-xs font-semibold text-white shadow-sm hover:bg-[#d53e02] cursor-pointer"
            >
              <Link to={`/owner/shop/${shop._id}/item/add`}>
                <Plus className="h-3.5 w-3.5" />
                Add Menu Item
              </Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Full-Width Editorial Hero Banner (directly beneath utility bar) */}
      <section className="relative w-full overflow-hidden bg-[#e4e1ea]">
        <div className="relative flex min-h-[288px] w-full flex-col justify-end md:h-72 lg:h-80">
          {shopImageUrl && !heroImageError ? (
            <img
              src={shopImageUrl}
              alt={shop.name}
              onError={() => setHeroImageError(true)}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#71547a]/25 via-[#ab2f00]/15 to-[#f5f2fb]">
              <div className="flex flex-col items-center gap-2 text-[#71547a]">
                <Store className="h-16 w-16 opacity-50" />
                <span className="text-xs font-semibold uppercase tracking-wider">
                  Shop image unavailable
                </span>
              </div>
            </div>
          )}

          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#1b1b21]/90 via-[#1b1b21]/40 to-transparent"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute inset-0 bg-[#ab2f00]/10 mix-blend-multiply"
            aria-hidden="true"
          />

          <div className="relative z-10 w-full p-5 sm:p-6 lg:p-8">
            <div className="max-w-2xl space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  className={
                    shop.isActive === false
                      ? "border-0 bg-[#ffdad6]/95 px-3 py-1 text-[11px] font-semibold text-[#93000a] hover:bg-[#ffdad6]/95"
                      : "border-0 bg-white/95 px-3 py-1 text-[11px] font-semibold text-[#1c6938] hover:bg-white/95"
                  }
                >
                  <span
                    className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${
                      shop.isActive === false ? "bg-[#ba1a1a]" : "bg-[#1c6938]"
                    }`}
                  />
                  {shop.isActive === false ? "Inactive" : "Active"}
                </Badge>
                {locationLabel && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#ffdbd1] backdrop-blur-sm">
                    <MapPin className="h-3.5 w-3.5" />
                    {locationLabel}
                  </span>
                )}
              </div>

              <h1 className="font-serif text-2xl font-semibold tracking-tight text-[#fbf8ff] sm:text-[32px] sm:leading-[40px]">
                {shop.name}
              </h1>

              <div className="flex flex-col gap-1.5 text-sm text-[#e4e1ea]/90 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5 sm:gap-y-1.5">
                <div className="flex items-start gap-1.5">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0 text-[#ffdbd1]" />
                  <span className="leading-relaxed">
                    {[shop.address, locationLabel].filter(Boolean).join(", ")}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <ChefHat className="h-4 w-4 shrink-0 text-[#ffdbd1]" />
                  <span>
                    {items.length} menu item{items.length === 1 ? "" : "s"}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 pt-6 sm:px-6 lg:px-8">
        {deleteMessage && (
          <div
            role="status"
            className="rounded-xl border border-[#a1f2b2]/60 bg-[#ebfef0] px-4 py-3 text-sm font-medium text-[#006d2e]"
          >
            {deleteMessage}
          </div>
        )}

        <section className="rounded-2xl border border-[#e4e1ea] bg-white p-5 shadow-sm sm:p-6">
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#71547a]">
                  Menu Management
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-serif text-2xl font-semibold tracking-tight text-[#1b1b21] sm:text-3xl">
                    Menu Inventory
                  </h2>
                  <span className="rounded-full bg-[#f5f2fb] px-2.5 py-1 text-xs font-semibold text-[#71547a]">
                    {items.length} item{items.length === 1 ? "" : "s"}
                  </span>
                </div>
                <p className="max-w-2xl text-sm leading-relaxed text-[#5b4139]">
                  Manage the dishes available at this establishment. Search, filter, and keep item details up to date.
                </p>
              </div>

              <div className="relative w-full lg:max-w-sm">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#71547a]" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search menu items..."
                  aria-label="Search menu items"
                  className="h-11 w-full rounded-xl border border-[#e4e1ea] bg-[#fbf8ff] pl-10 pr-4 text-sm text-[#1b1b21] placeholder:text-[#5b4139]/60 focus:border-[#ab2f00]/40 focus:outline-none focus:ring-2 focus:ring-[#ab2f00]/20"
                />
              </div>
            </div>

            {hasMenuItems && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedCategory("all")}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    selectedCategory === "all"
                      ? "bg-[#ab2f00] text-white shadow-sm"
                      : "bg-[#f5f2fb] text-[#5b4139] hover:bg-[#efecf5] hover:text-[#1b1b21]"
                  }`}
                >
                  All ({items.length})
                </button>
                {categories.map((category) => (
                  <button
                    key={category.name}
                    type="button"
                    onClick={() => setSelectedCategory(category.name)}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      selectedCategory === category.name
                        ? "bg-[#ab2f00] text-white shadow-sm"
                        : "bg-[#f5f2fb] text-[#5b4139] hover:bg-[#efecf5] hover:text-[#1b1b21]"
                    }`}
                  >
                    {category.name} ({category.count})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6">
            {!hasMenuItems ? (
              <AddFirstItem shopId={shop._id} />
            ) : showFilterEmpty ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#e4beb4] bg-[#fffaf8] px-6 py-14 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#ffdbd1]/60 text-[#ab2f00]">
                  <SearchX className="h-7 w-7" />
                </div>
                <h3 className="mt-4 font-serif text-xl font-semibold text-[#1b1b21]">
                  No matching items found
                </h3>
                <p className="mt-2 max-w-md text-sm leading-relaxed text-[#5b4139]">
                  Try adjusting your search or category filter to see more menu items.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setSearchTerm("");
                    setSelectedCategory("all");
                  }}
                  className="mt-5 h-9 rounded-xl border-[#e4e1ea] bg-white px-4 text-sm font-semibold text-[#1b1b21] hover:bg-[#f5f2fb] cursor-pointer"
                >
                  Clear filters
                </Button>
              </div>
            ) : (
              <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                {filteredItems.map((item) => (
                  <ItemCard key={item._id} item={item} shopId={shop._id} />
                ))}
              </div>
            )}
          </div>
        </section>

        <RecentOrders shopId={shop._id} />
      </div>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(open) => {
          // The dialog can only be closed while no request is running.
          if (isDeleting) return;

          setDeleteDialogOpen(open);
        }}
      >
        <DialogContent className="overflow-hidden border-[#e4e1ea] p-0 sm:max-w-md">
          <div className="p-6">
            <DialogHeader className="space-y-3 text-left">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#ffdad6]/70 text-[#ba1a1a]">
                <Trash2 className="h-6 w-6" />
              </div>
              <DialogTitle className="font-serif text-2xl font-semibold tracking-tight text-[#1b1b21]">
                Delete this shop?
              </DialogTitle>
              <DialogDescription className="text-sm leading-relaxed text-[#5b4139]">
                Are you sure you want to continue? If the shop has no order or
                delivery history, it and its menu items will be permanently
                deleted. If resolved history exists, the shop will be deactivated
                to preserve its history. Shops with unresolved orders or delivery
                assignments cannot be removed.
              </DialogDescription>
            </DialogHeader>

            {deleteError && (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-[#ffdad6] bg-[#fff5f4] px-3 py-2.5 text-sm font-medium text-[#ba1a1a]"
              >
                {deleteError}
              </p>
            )}
          </div>

          <DialogFooter className="border-t border-[#eae7ef] bg-[#fbf8ff] px-6 py-4 sm:flex-row sm:justify-end sm:space-x-2">
            <Button
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={isDeleting}
              className="h-10 rounded-xl border-[#e4e1ea] bg-white px-4 text-sm font-semibold text-[#1b1b21] hover:bg-[#f5f2fb] cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              onClick={handleConfirmDelete}
              disabled={isDeleting}
              className="h-10 rounded-xl bg-[#ba1a1a] px-4 text-sm font-semibold text-white hover:bg-[#93000a] cursor-pointer"
            >
              {isDeleting ? "Deleting..." : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
