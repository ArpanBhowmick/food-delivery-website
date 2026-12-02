import { useShopApi } from "@/hook/useShopApi";
import type { IShop } from "@/types/shop.types";
import { Clock, MapPin, Navigation2, Store } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

type DisplayShop = IShop & {
  rating: number;
  tags: string;
  distance: string;
  time: string;
  description: string;
};

const DEFAULT_DESCRIPTIONS = [
  "Artisanal regional curries, tandoori specialties, and freshly baked breads.",
  "Authentic heritage recipes, slow-cooked delicacies, and aromatic spices.",
  "Handcrafted signature dishes, gourmet grills, and rich savory flavors.",
  "Traditional homestyle preparations made fresh daily with local ingredients.",
];

const getCategories = (tags: string | string[] | undefined): string[] => {
  if (!tags) return [];
  if (Array.isArray(tags)) return tags.map((t) => t.trim()).filter(Boolean);
  return tags
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
};

const BestShopCard = ({ city = "Kolkata" }) => {
  const navigate = useNavigate();

  const { getShopsByCity } = useShopApi();

  const [shops, setShops] = useState<DisplayShop[]>([]);

  useEffect(() => {
    const fetchShops = async () => {
      if (!city) return;

      try {
        const response = await getShopsByCity(city);

        const shopsWithDisplayData = response.shops.map(
          (shop: IShop & { description?: string }, index: number) => ({
            ...shop,
            rating: 4.8,
            tags: "North Indian, Mughlai",
            distance: "2.1 km",
            time: "25 min",
            description:
              shop.description?.trim() ||
              DEFAULT_DESCRIPTIONS[index % DEFAULT_DESCRIPTIONS.length],
          }),
        );

        setShops(shopsWithDisplayData);
      } catch (error) {
        console.log(error);
      }
    };

    fetchShops();
  }, [city]);

  return (
    <section
      id="restaurants-section"
      className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-12 py-4"
    >
      <div className="flex items-center justify-between mb-5">
        <div>
          <h2 className="text-[22px] font-extrabold text-[#0f172a] tracking-tight">
            Restaurants Near You
          </h2>
          <p className="text-[13px] text-slate-500">
            Top-rated neighborhood kitchens delivering to {city}
          </p>
        </div>
        <div className="inline-flex items-center gap-1.5 text-[#6d28d9] font-bold text-[14px]">
          <MapPin className="w-4 h-4" />
          <span className="truncate max-w-[200px]">{city}</span>
        </div>
      </div>

      {/* 4 Columns Desktop Grid */}
      {shops.length === 0 ? (
        <div className="bg-white rounded-3xl p-10 text-center border border-purple-100 space-y-3">
          <Store className="w-12 h-12 text-purple-300 mx-auto" />
          <h4 className="font-bold text-slate-800 text-lg">
            No restaurants available in {city}
          </h4>
          <p className="text-sm text-slate-500">
            Please check back later for kitchens near you.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          {shops.map((shop) => {
            const categories = getCategories(shop.tags);

            return (
              <div
                key={shop._id}
                onClick={() => navigate(`/shop/${shop._id}`)}
                className="group bg-white rounded-3xl overflow-hidden shadow-sm hover:shadow-xl hover:shadow-purple-500/10 border border-purple-100 transition-all duration-300 cursor-pointer flex flex-col h-full"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-purple-50 shrink-0">
                  <img
                    src={shop.image?.url}
                    alt={shop.name}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-full shadow-xs border bg-white/95 border-purple-100 flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-[#6d28d9]">
                      {shop.rating} ★
                    </span>
                  </div>
                </div>
                <div className="p-5 flex-1 flex flex-col justify-between">
                  <div className="space-y-1.5">
                    <h3 className="text-[17px] font-bold text-[#0f172a] group-hover:text-[#6d28d9] transition-colors truncate">
                      {shop.name}
                    </h3>
                    <p className="text-[12px] text-slate-500 leading-relaxed overflow-hidden line-clamp-2">
                      {shop.description}
                    </p>
                    {categories.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        {categories.map((category) => (
                          <span
                            key={category}
                            className="rounded-md bg-gray-100 px-2 py-0.5 text-[10px] font-semibold text-gray-500 truncate"
                          >
                            {category}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-3 border-t border-purple-100/60 text-[12px] text-slate-500 font-medium mt-3">
                    <span className="flex items-center gap-1.5">
                      <Navigation2 className="w-4 h-4 text-[#6d28d9]" />
                      {shop.distance}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Clock className="w-4 h-4 text-[#6d28d9]" />
                      {shop.time}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};

export default BestShopCard;
