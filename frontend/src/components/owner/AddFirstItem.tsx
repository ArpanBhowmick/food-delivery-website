import { ChefHat, Plus } from "lucide-react";
import { Button } from "../ui/button";
import { Link } from "react-router-dom";

interface firstItemProps {
  shopId: string;
}

export const AddFirstItem = ({ shopId }: firstItemProps) => {
  return (
    <div className="rounded-3xl border border-[#e4beb4]/40 bg-[#fffaf8] px-6 py-14 text-center shadow-sm sm:px-10">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#ffdbd1] text-[#ab2f00]">
        <ChefHat className="h-8 w-8" />
      </div>

      <p className="mt-6 text-[11px] font-semibold uppercase tracking-[0.24em] text-[#71547a]">
        Menu Inventory
      </p>
      <h3 className="mt-2 font-serif text-3xl font-semibold tracking-tight text-[#1b1b21]">
        Add Your First Menu Item
      </h3>

      <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-[#5b4139] sm:text-base">
        Your menu is empty. Add your first dish to start showcasing your offerings
        and managing your establishment&apos;s inventory.
      </p>

      <Button
        asChild
        className="mt-8 h-11 rounded-xl bg-[#ab2f00] px-6 text-sm font-semibold text-white shadow-sm hover:bg-[#d53e02] cursor-pointer"
      >
        <Link to={`/owner/shop/${shopId}/item/add`}>
          <Plus className="h-4 w-4" />
          Add First Menu Item
        </Link>
      </Button>
    </div>
  );
};
