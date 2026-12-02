import {
  BarChart3,
  ClipboardList,
  Flame,
  LogOut,
  Settings,
  Store,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { useSelector } from "react-redux";
import type { RootState } from "@/store/store";
import useLogout from "@/hook/useLogout";

const OwnerSidebar = () => {
  const location = useLocation();
  const user = useSelector((state: RootState) => state.auth.user);
  const logOut = useLogout();

  const handleLogout = async () => {
    try {
      await logOut();
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  // Derive avatar initials
  const initials = user?.name
    ? user.name
        .split(" ")
        .filter(Boolean)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : "OW";

  const isMyShopsActive =
    location.pathname === "/owner" ||
    location.pathname.startsWith("/owner/shop");

  const isOrdersActive = location.pathname.startsWith("/owner/orders");

  return (
    <aside className="h-full w-16 md:w-64 lg:w-72 flex-shrink-0 bg-[#f5f2fb] border-r border-[#e4e1ea] flex flex-col justify-between overflow-y-auto z-20 shadow-xs transition-all duration-200">
      <div className="flex flex-col">
        {/* Branding Header */}
        <div className="px-3 md:px-6 pt-5 pb-5 border-b border-[#e4e1ea]/60">
          <div className="flex items-center gap-3 justify-center md:justify-start">
            <div className="w-10 h-10 rounded-xl bg-[#ab2f00] flex items-center justify-center text-white shadow-sm shrink-0">
              <Flame size={22} className="text-white" />
            </div>
            <div className="hidden md:flex flex-col min-w-0">
              <span className="font-serif text-lg font-bold text-[#1b1b21] tracking-tight leading-none">
                ZEST
              </span>
              <span className="text-[10px] font-bold text-[#71547a] tracking-widest uppercase mt-1">
                PARTNER OS
              </span>
            </div>
          </div>
        </div>

        {/* Operations Section */}
        <div className="px-2 md:px-4 py-3">
          <p className="hidden md:block px-3 pb-2 text-[11px] font-bold text-[#5b4139]/80 uppercase tracking-wider">
            Operations
          </p>
          <nav className="flex flex-col gap-1.5">
            {/* My Shops Navigation */}
            <Link
              to="/owner"
              title="My Shops"
              className={`flex items-center justify-center md:justify-between px-2.5 md:px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                isMyShopsActive
                  ? "bg-[#ab2f00] text-white shadow-sm"
                  : "text-[#5b4139] hover:bg-[#eae7ef] hover:text-[#1b1b21]"
              }`}
            >
              <div className="flex items-center gap-3">
                <Store size={20} className="shrink-0" />
                <span className="hidden md:inline">My Shops</span>
              </div>
            </Link>

            {/* Orders Navigation */}
            <Link
              to="/owner/orders"
              title="Orders"
              className={`flex items-center justify-center md:justify-between px-2.5 md:px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                isOrdersActive
                  ? "bg-[#ab2f00] text-white shadow-sm"
                  : "text-[#5b4139] hover:bg-[#eae7ef] hover:text-[#1b1b21]"
              }`}
            >
              <div className="flex items-center gap-3">
                <ClipboardList size={20} className="shrink-0" />
                <span className="hidden md:inline">Orders</span>
              </div>
            </Link>
          </nav>
        </div>

        {/* Intelligence Section (Coming Soon) */}
        <div className="px-2 md:px-4 py-2">
          <p className="hidden md:block px-3 pb-2 text-[11px] font-bold text-[#5b4139]/80 uppercase tracking-wider">
            Intelligence
          </p>
          <div className="flex flex-col gap-1.5">
            {/* Analytics (Soon) */}
            <div
              title="Analytics (Coming Soon)"
              className="flex items-center justify-center md:justify-between px-2.5 md:px-3 py-2.5 rounded-xl text-sm text-[#5b4139]/50 cursor-not-allowed select-none"
            >
              <div className="flex items-center gap-3">
                <BarChart3 size={20} className="shrink-0" />
                <span className="hidden md:inline">Analytics</span>
              </div>
              <span className="hidden md:inline px-2 py-0.5 rounded-full bg-[#eae7ef] text-[#5b4139] text-[10px] font-bold">
                Soon
              </span>
            </div>

            {/* Settings (Soon) */}
            <div
              title="Settings (Coming Soon)"
              className="flex items-center justify-center md:justify-between px-2.5 md:px-3 py-2.5 rounded-xl text-sm text-[#5b4139]/50 cursor-not-allowed select-none"
            >
              <div className="flex items-center gap-3">
                <Settings size={20} className="shrink-0" />
                <span className="hidden md:inline">Settings</span>
              </div>
              <span className="hidden md:inline px-2 py-0.5 rounded-full bg-[#eae7ef] text-[#5b4139] text-[10px] font-bold">
                Soon
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* User Profile & Logout Footer */}
      <div className="p-2 md:p-3.5 m-2 md:m-3 rounded-xl bg-[#efecf5] flex items-center justify-between border border-[#e4e1ea] shadow-xs">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-full bg-[#71547a] flex items-center justify-center text-white text-xs font-bold shrink-0">
            {initials}
          </div>
          <div className="hidden md:block min-w-0">
            <p className="text-xs font-semibold text-[#1b1b21] truncate max-w-[120px] lg:max-w-[140px]">
              {user?.name || "Restaurant Owner"}
            </p>
            <p className="text-[11px] text-[#71547a] truncate">
              Partner • Owner
            </p>
          </div>
        </div>
        <button
          onClick={handleLogout}
          type="button"
          title="Logout"
          className="p-1.5 rounded-lg text-[#5b4139] hover:bg-[#eae7ef] hover:text-[#ba1a1a] transition-colors cursor-pointer"
        >
          <LogOut size={18} />
        </button>
      </div>
    </aside>
  );
};

export default OwnerSidebar;
