import type { IItem } from "@/types/item.types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IndianRupee, PenLine, Trash2, UtensilsCrossed } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useItemApi } from "@/hook/useItemApi";
import { removeItem } from "@/store/ItemSlice";
import type { AppDispatch } from "@/store/store";
import { useDispatch } from "react-redux";

interface ItemCardProps {
  item: IItem;
  shopId: string;
}

const ItemCard = ({ item, shopId }: ItemCardProps) => {
  const { deleteItem } = useItemApi();
  const dispatch = useDispatch<AppDispatch>();
  const [imageError, setImageError] = useState(false);

  const handleDelete = async () => {
    try {
      await deleteItem(shopId, item._id);
      dispatch(removeItem(item._id));
    } catch (error) {
      console.log(error);
    }
  };

  const imageUrl = item.image?.url;

  return (
    <article className="group flex h-full flex-col overflow-hidden rounded-2xl border border-[#e4e1ea] bg-white shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:shadow-md">
      <div className="relative h-52 overflow-hidden bg-[#efecf5]">
        {imageUrl && !imageError ? (
          <img
            src={imageUrl}
            alt={item.name}
            onError={() => setImageError(true)}
            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#ffdbd1]/50 via-[#f5f2fb] to-[#e4e1ea] text-[#71547a]">
            <UtensilsCrossed className="h-10 w-10 opacity-60" />
            <span className="text-[11px] font-semibold uppercase tracking-wider">
              No image
            </span>
          </div>
        )}

        <div className="absolute left-3 top-3 flex flex-wrap gap-2">
          <Badge
            className={
              item.isAvailable
                ? "border-0 bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#1c6938] shadow-sm backdrop-blur-sm hover:bg-white/95"
                : "border-0 bg-[#ffdad6]/95 px-2.5 py-1 text-[11px] font-semibold text-[#93000a] shadow-sm backdrop-blur-sm hover:bg-[#ffdad6]/95"
            }
          >
            <span
              className={`mr-1.5 inline-block h-1.5 w-1.5 rounded-full ${
                item.isAvailable ? "bg-[#1c6938]" : "bg-[#ba1a1a]"
              }`}
            />
            {item.isAvailable ? "In Stock" : "Out of Stock"}
          </Badge>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#71547a]">
              {item.category}
            </p>
            <h3 className="mt-1 truncate font-serif text-xl font-semibold leading-tight text-[#1b1b21]">
              {item.name}
            </h3>
          </div>
          <div className="shrink-0 rounded-lg bg-[#f5f2fb] px-2.5 py-1.5 text-[#ab2f00]">
            <span className="flex items-center text-base font-bold leading-none">
              <IndianRupee className="mr-0.5 h-4 w-4" strokeWidth={2.5} />
              {item.price}
            </span>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {item.foodType === "veg" ? (
            <Badge className="border border-[#a1f2b2]/60 bg-[#ebfef0] px-2 py-0.5 text-[11px] font-semibold text-[#006d2e] hover:bg-[#ebfef0]">
              <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#1c6938]" />
              Veg
            </Badge>
          ) : (
            <Badge className="border border-[#ffdad6] bg-[#fff5f4] px-2 py-0.5 text-[11px] font-semibold text-[#ba1a1a] hover:bg-[#fff5f4]">
              <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#ba1a1a]" />
              Non-Veg
            </Badge>
          )}
        </div>

        <p className="mt-3 line-clamp-2 min-h-[2.75rem] flex-1 text-sm leading-relaxed text-[#5b4139]">
          {item.description || "No description provided."}
        </p>

        <div className="mt-4 flex items-center gap-2 border-t border-[#eae7ef] pt-4">
          <Button
            asChild
            variant="outline"
            className="h-9 flex-1 rounded-xl border-[#e4e1ea] bg-[#fbf8ff] text-xs font-semibold text-[#1b1b21] hover:bg-[#f5f2fb] hover:text-[#1b1b21] cursor-pointer"
          >
            <Link to={`/owner/shop/${item.shop}/item/edit/${item._id}`}>
              <PenLine className="h-4 w-4" />
              Edit
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={handleDelete}
            aria-label={`Delete ${item.name}`}
            className="h-9 rounded-xl border-[#ffdad6] bg-white px-3 text-[#ba1a1a] hover:bg-[#fff5f4] hover:text-[#93000a] cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </article>
  );
};

export default ItemCard;
