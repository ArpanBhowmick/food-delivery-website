import { useState } from "react";
import type { IShop } from "@/types/shop.types";
import { Building2, ChefHat, MapPin, Pencil, Store } from "lucide-react";
import { Link } from "react-router-dom";

interface ShopCardProps {
  shop: IShop;
}

const ShopCard = ({ shop }: ShopCardProps) => {
  const [imageError, setImageError] = useState(false);
  const isActive = shop.isActive !== false;

  return (
    <article
      className="flex flex-col rounded-2xl bg-white shadow-sm overflow-hidden transition-all duration-300 hover:shadow-md border border-[#e4e1ea]"
      data-city={shop.city}
      data-name={shop.name}
      data-status={isActive ? "active" : "inactive"}
    >
      {/* Visual Ambiance Frame */}
      <div className="relative w-full h-56 overflow-hidden bg-[#efecf5]">
        {shop.image?.url && !imageError ? (
          <img
            src={shop.image.url}
            alt={shop.name}
            onError={() => setImageError(true)}
            className="w-full h-full object-cover transition-transform duration-500 hover:scale-105"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#71547a]/20 via-[#ab2f00]/10 to-[#1c6938]/20 text-[#5b4139]">
            <Store size={44} className="text-[#71547a]/60 mb-1" />
            <span className="text-xs font-semibold text-[#5b4139]/80 uppercase tracking-wider">
              {shop.city}
            </span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-[#1b1b21]/80 via-transparent to-black/20 pointer-events-none" />

        {/* Top Badges */}
        <div className="absolute top-4 left-4 right-4 flex items-center justify-between">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold shadow-sm ${
              isActive
                ? "bg-white/95 backdrop-blur-md text-[#1c6938]"
                : "bg-[#ffdad6] text-[#93000a]"
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                isActive ? "bg-[#1c6938] animate-pulse" : "bg-[#ba1a1a]"
              }`}
            />
            {isActive ? "Active • Accepting Orders" : "Inactive"}
          </span>
        </div>

        {/* Bottom Title Overlay */}
        <div className="absolute bottom-4 left-4 right-4 pointer-events-none">
          <span className="text-[11px] font-semibold text-[#ffdbd1] uppercase tracking-wider">
            {shop.city}
            {shop.state ? ` • ${shop.state}` : ""}
          </span>
          <h2 className="text-2xl font-serif font-semibold text-white drop-shadow-sm leading-tight mt-0.5 truncate">
            {shop.name}
          </h2>
        </div>
      </div>

      {/* Establishment Details Body */}
      <div className="p-6 flex flex-col flex-1 justify-between gap-6">
        <div className="space-y-4">
          {/* Full Specific Address */}
          <div className="flex items-start gap-3">
            <MapPin size={20} className="text-[#ab2f00] shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <p className="text-base font-semibold text-[#1b1b21] truncate">
                {shop.name}
              </p>
              <p className="text-sm text-[#5b4139] leading-relaxed line-clamp-2">
                {shop.address}
              </p>
            </div>
          </div>

          {/* Geographic Meta */}
          <div className="flex flex-wrap items-center gap-2 pl-8">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#71547a] bg-[#efecf5] px-2.5 py-1 rounded-md">
              <Building2 size={14} />
              {shop.city}
              {shop.state ? `, ${shop.state}` : ""}
            </span>
          </div>
        </div>

        {/* Direct Operational Actions */}
        <div className="flex items-center gap-3 pt-4 border-t border-[#eae7ef]">
          <Link
            to={`/owner/shop/${shop._id}`}
            className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#71547a] text-white hover:bg-[#583d61] transition-colors text-sm font-semibold shadow-sm cursor-pointer"
          >
            <ChefHat size={18} />
            <span>Manage Shop &amp; Menu</span>
          </Link>
          <Link
            to={`/owner/shop/edit/${shop._id}`}
            className="flex items-center justify-center p-2.5 rounded-xl bg-[#efecf5] hover:bg-[#eae7ef] text-[#5b4139] transition-colors cursor-pointer"
            title="Edit Establishment Details"
          >
            <Pencil size={18} />
          </Link>
        </div>
      </div>
    </article>
  );
};

export default ShopCard;
