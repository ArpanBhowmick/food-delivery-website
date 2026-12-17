import { CheckCircle2, ImageIcon, Info } from "lucide-react";
import React from "react";

const TipsCard = () => {
  return (
    <div className="rounded-2xl border border-[#e4e1ea] bg-white p-5 sm:p-6 shadow-sm">
      <h2 className="text-base font-semibold text-[#1b1b21] mb-4">
        Tips for Success
      </h2>

      <div className="space-y-4">
        <div className="flex gap-3">
          <div className="mt-0.5 rounded-lg bg-[#ffdbd1] p-1.5 text-[#ab2f00] h-fit shrink-0">
            <Info className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-[#1b1b21]">
              Use a clear restaurant name
            </h4>
            <p className="text-xs text-[#5b4139] mt-0.5 leading-relaxed">
              Choose a name that&apos;s easy to remember and represents your
              cuisine.
            </p>
          </div>
        </div>

        <div className="flex gap-3">
          <div className="mt-0.5 rounded-lg bg-[#ffdbd1] p-1.5 text-[#ab2f00] h-fit shrink-0">
            <ImageIcon className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-[#1b1b21]">
              Add a high-quality image
            </h4>
            <p className="text-xs text-[#5b4139] mt-0.5 leading-relaxed">
              Upload a clear logo or image to attract more customers.
            </p>
          </div>
        </div>

        <div className="flex gap-3">
          <div className="mt-0.5 rounded-lg bg-[#ebfef0] p-1.5 text-[#1c6938] h-fit shrink-0">
            <CheckCircle2 className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-sm font-semibold text-[#1b1b21]">
              Provide accurate details
            </h4>
            <p className="text-xs text-[#5b4139] mt-0.5 leading-relaxed">
              Double-check your address and contact information.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default React.memo(TipsCard);