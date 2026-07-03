"use client";

import { Info, X } from "lucide-react";
import { useState } from "react";

export function LibraryUpdateNotice(): JSX.Element | null {
  const [isVisible, setIsVisible] = useState(true);

  if (!isVisible) {
    return null;
  }

  return (
    <section className="px-[55px] pt-3 max-md:px-5">
      <div className="flex min-h-[46px] items-center gap-3 rounded-[13px] border border-[#e6e6e6] bg-white px-4 text-sm text-[#171717]">
        <Info className="h-4 w-4 shrink-0 text-[#454545]" aria-hidden="true" />
        <p className="min-w-0 flex-1 truncate">
          Update June 16: Document intake, OCR, extraction, and exports now live in the private library workflow.
        </p>
        <button
          type="button"
          aria-label="Dismiss update"
          onClick={() => setIsVisible(false)}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#171717] transition hover:bg-[#f5f5f5] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
