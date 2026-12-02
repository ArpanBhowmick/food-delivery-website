import { useMemo, useState } from "react";
import ShopCard from "@/components/owner/ShopCard";
import { useSelector } from "react-redux";
import type { RootState } from "@/store/store";
import { ChevronDown, PlusCircle, Search, SearchX } from "lucide-react";
import { Link } from "react-router-dom";

export default function MyShops() {
  const shops = useSelector((state: RootState) => state.shop.shops);

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [selectedCity, setSelectedCity] = useState("all");

  // Dynamically extract unique cities from existing owner shops
  const cities = useMemo(() => {
    const set = new Set<string>();
    shops.forEach((shop) => {
      if (shop.city && shop.city.trim()) {
        set.add(shop.city.trim());
      }
    });
    return Array.from(set).sort();
  }, [shops]);

  // Counts for status tabs
  const activeCount = useMemo(
    () => shops.filter((s) => s.isActive !== false).length,
    [shops]
  );
  const inactiveCount = useMemo(
    () => shops.filter((s) => s.isActive === false).length,
    [shops]
  );

  // Filter shops locally using actual data
  const filteredShops = useMemo(() => {
    return shops.filter((shop) => {
      // 1. Search term filter (name, address, city, state)
      if (searchTerm.trim()) {
        const query = searchTerm.toLowerCase().trim();
        const matchesName = shop.name?.toLowerCase().includes(query);
        const matchesAddress = shop.address?.toLowerCase().includes(query);
        const matchesCity = shop.city?.toLowerCase().includes(query);
        const matchesState = shop.state?.toLowerCase().includes(query);

        if (!matchesName && !matchesAddress && !matchesCity && !matchesState) {
          return false;
        }
      }

      // 2. Status filter
      if (statusFilter === "active" && shop.isActive === false) {
        return false;
      }
      if (statusFilter === "inactive" && shop.isActive !== false) {
        return false;
      }

      // 3. City filter
      if (
        selectedCity !== "all" &&
        shop.city?.toLowerCase().trim() !== selectedCity.toLowerCase().trim()
      ) {
        return false;
      }

      return true;
    });
  }, [shops, searchTerm, statusFilter, selectedCity]);

  const handleResetFilters = () => {
    setSearchTerm("");
    setStatusFilter("all");
    setSelectedCity("all");
  };

  return (
    <div className="w-full flex-1 bg-[#fbf8ff] text-[#1b1b21] pb-12">
      <div className="flex flex-col w-full">
        {/* Interactive View State Controller & Page Header */}
        <section className="px-4 sm:px-6 lg:px-10 pt-6 sm:pt-8 pb-6 border-b border-[#e4e1ea]/60 bg-[#fbf8ff]">
          {/* Breadcrumb */}
          <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-[#71547a] uppercase tracking-widest">
                OWNER CONSOLE
              </span>
              <span className="text-[#dbd9e1] font-bold">/</span>
              <span className="text-[11px] font-bold text-[#ab2f00] uppercase tracking-widest flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#ab2f00] animate-pulse" />
                ESTABLISHMENTS
              </span>
            </div>
          </div>

          {/* Editorial Header & Main CTA */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="max-w-3xl space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-3xl sm:text-4xl font-serif font-semibold text-[#1b1b21] tracking-tight">
                  My Shops
                </h1>
                <span className="px-2.5 py-0.5 rounded-full bg-[#eae7ef] text-[#71547a] text-xs font-semibold">
                  {shops.length} Outlet{shops.length === 1 ? "" : "s"} Registered
                </span>
              </div>
              <p className="text-sm sm:text-base text-[#5b4139] max-w-2xl leading-relaxed">
                Manage your registered culinary establishments, access individual back-of-house operations, and monitor active dispatch statuses across your regional outlets.
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <Link
                to="/owner/shop/create"
                className="flex items-center gap-2 px-5 py-3 rounded-xl bg-[#ab2f00] hover:bg-[#d53e02] text-white text-sm font-semibold shadow-md transition-all active:scale-[0.98] cursor-pointer"
              >
                <PlusCircle size={20} />
                <span>+ Register New Establishment</span>
              </Link>
            </div>
          </div>
        </section>

        {/* POPULATED PORTFOLIO VIEW CONTAINER */}
        <div className="flex flex-col w-full px-4 sm:px-6 lg:px-10 py-6 sm:py-8 gap-8">
          {/* Filtering & Search Toolbar */}
          <div className="p-4 rounded-2xl bg-[#f5f2fb] shadow-sm flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 border border-[#e4e1ea]">
            {/* Search Input */}
            <div className="relative flex-1 max-w-lg">
              <Search
                size={18}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#5b4139]"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search establishments by name, locality, or address..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white text-[#1b1b21] placeholder:text-[#5b4139]/70 text-sm focus:outline-none focus:ring-2 focus:ring-[#ab2f00]/30 shadow-xs border border-transparent focus:border-[#ab2f00]/40 transition-all"
              />
            </div>

            {/* Filters & Sorting Controls */}
            <div className="flex flex-wrap items-center gap-3">
              {/* Status Filter Pills */}
              <div className="flex items-center bg-[#efecf5] p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setStatusFilter("all")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    statusFilter === "all"
                      ? "bg-white text-[#1b1b21] shadow-xs"
                      : "text-[#5b4139] hover:text-[#1b1b21]"
                  }`}
                >
                  All ({shops.length})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("active")}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    statusFilter === "active"
                      ? "bg-white text-[#1b1b21] shadow-xs"
                      : "text-[#5b4139] hover:text-[#1b1b21]"
                  }`}
                >
                  Active ({activeCount})
                </button>
                {inactiveCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setStatusFilter("inactive")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                      statusFilter === "inactive"
                        ? "bg-white text-[#1b1b21] shadow-xs"
                        : "text-[#5b4139] hover:text-[#1b1b21]"
                    }`}
                  >
                    Inactive ({inactiveCount})
                  </button>
                )}
              </div>

              {/* Dynamic City Dropdown */}
              <div className="relative">
                <select
                  value={selectedCity}
                  onChange={(e) => setSelectedCity(e.target.value)}
                  className="appearance-none pl-3.5 pr-8 py-2 rounded-xl bg-white text-[#1b1b21] text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#ab2f00]/30 shadow-xs cursor-pointer border border-[#e4e1ea]"
                >
                  <option value="all">All Cities</option>
                  {cities.map((city) => (
                    <option key={city} value={city}>
                      {city}
                    </option>
                  ))}
                </select>
                <ChevronDown
                  size={16}
                  className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5b4139]"
                />
              </div>
            </div>
          </div>

          {/* Restaurant Portfolio Grid */}
          {filteredShops.length > 0 ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {filteredShops.map((shop) => (
                <ShopCard key={shop._id} shop={shop} />
              ))}
            </div>
          ) : (
            /* Empty Search Feedback */
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-2xl bg-[#f5f2fb] border border-dashed border-[#e4beb4]">
              <SearchX size={44} className="text-[#5b4139] mb-2" />
              <h3 className="text-xl font-serif font-semibold text-[#1b1b21]">
                No Establishments Found
              </h3>
              <p className="text-sm text-[#5b4139] max-w-sm mt-1">
                We couldn't find any registered outlet matching your search criteria. Try adjusting the keywords or clear filters.
              </p>
              <button
                type="button"
                onClick={handleResetFilters}
                className="mt-4 px-4 py-2 rounded-xl bg-[#efecf5] hover:bg-[#eae7ef] text-[#1b1b21] text-xs font-semibold transition-colors cursor-pointer"
              >
                Clear Filters
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
