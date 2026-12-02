import { Plus, Store } from "lucide-react";
import { Link } from "react-router-dom";

export default function EmptyDashboard() {
  return (
    <div className="flex flex-col items-center justify-center w-full px-4 sm:px-6 lg:px-10 py-12 md:py-16 bg-[#fbf8ff]">
      <div className="max-w-xl w-full p-8 md:p-12 rounded-3xl bg-white shadow-md border border-[#e4e1ea] flex flex-col items-center text-center space-y-6">
        {/* Warm Handcrafted Graphic Badge */}
        <div className="relative w-24 h-24 rounded-3xl bg-[#ffdbd1] flex items-center justify-center shadow-inner">
          <Store size={44} className="text-[#ab2f00]" />
          <span className="absolute -top-1 -right-1 w-6 h-6 rounded-full bg-[#ab2f00] flex items-center justify-center text-white">
            <Plus size={14} />
          </span>
        </div>

        {/* Heading & Editorial Copy */}
        <div className="space-y-2">
          <span className="text-xs font-bold text-[#71547a] uppercase tracking-widest">
            WELCOME TO ZEST PARTNER OS
          </span>
          <h2 className="text-2xl sm:text-3xl font-serif font-semibold text-[#1b1b21] tracking-tight">
            No Culinary Establishments Yet
          </h2>
          <p className="text-sm sm:text-base text-[#5b4139] max-w-md mx-auto leading-relaxed">
            Register your first restaurant to unlock live menu curation, multi-station kitchen display routing, and unified courier dispatch tracking.
          </p>
        </div>

        {/* Action Button */}
        <div className="pt-2 w-full sm:w-auto">
          <Link
            to="/owner/shop/create"
            className="w-full sm:w-auto flex items-center justify-center gap-2 px-6 py-3.5 rounded-xl bg-[#ab2f00] hover:bg-[#d53e02] text-white text-sm font-semibold shadow-md transition-all active:scale-[0.98] cursor-pointer"
          >
            <Plus size={20} />
            <span>Create Your First Restaurant</span>
          </Link>
        </div>

        {/* Setup Guidance Steps */}
        <div className="w-full pt-6 border-t border-[#eae7ef] grid grid-cols-1 sm:grid-cols-3 gap-4 text-left">
          <div className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-[#eae7ef] text-[#1b1b21] flex items-center justify-center text-xs font-bold shrink-0">
              1
            </span>
            <p className="text-xs text-[#5b4139]">
              Input kitchen address &amp; operational zone
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-[#eae7ef] text-[#1b1b21] flex items-center justify-center text-xs font-bold shrink-0">
              2
            </span>
            <p className="text-xs text-[#5b4139]">
              Upload dishes, stations &amp; allergen tags
            </p>
          </div>
          <div className="flex items-start gap-2.5">
            <span className="w-6 h-6 rounded-full bg-[#eae7ef] text-[#1b1b21] flex items-center justify-center text-xs font-bold shrink-0">
              3
            </span>
            <p className="text-xs text-[#5b4139]">
              Switch on live KDS order routing
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
