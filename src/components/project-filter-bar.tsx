"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import type { ProjectSortFilter } from "@/lib/services/project-service";

type ProjectFilterBarProps = {
  query: string;
  sort: ProjectSortFilter;
};

const sortOptions = [
  { value: "updated", label: "Last updated" },
  { value: "created", label: "Date created" }
] as const satisfies ReadonlyArray<{ value: ProjectSortFilter; label: string }>;

function getSortLabel(sort: ProjectSortFilter): string {
  return sortOptions.find((option) => option.value === sort)?.label ?? "Last updated";
}

export function ProjectFilterBar({ query, sort }: ProjectFilterBarProps): JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  function updateFilters(nextValues: Partial<Record<"q" | "sort", string>>): void {
    const params = new URLSearchParams();
    const nextQuery = nextValues.q ?? query;
    const nextSort = nextValues.sort ?? sort;

    if (nextQuery.trim().length > 0) {
      params.set("q", nextQuery.trim());
    }

    if (nextSort !== "updated") {
      params.set("sort", nextSort);
    }

    const search = params.toString();
    router.push(search.length > 0 ? `${pathname}?${search}` : pathname);
  }

  useEffect(() => {
    function closeOnOutsidePointer(event: PointerEvent): void {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  return (
    <form
      className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        updateFilters({ q: String(data.get("q") ?? "") });
      }}
    >
      <label className="relative block w-full sm:w-80">
        <span className="sr-only">Search projects by name or exact ID</span>
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777]" aria-hidden="true" />
        <input
          name="q"
          type="search"
          defaultValue={query}
          placeholder="Search by name or exact ID"
          className="h-8 w-full rounded-lg border border-[#e7e7e7] bg-white pl-9 pr-3 text-sm text-[#1f1f1f] outline-none transition placeholder:text-[#8a8a8a] focus:border-[#c9c9c9] focus:ring-2 focus:ring-[#ececec]"
        />
      </label>

      <div ref={dropdownRef} className="relative w-full sm:w-[190px]">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((current) => !current)}
          className="flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-[#e5e5e5] bg-white px-3 text-sm shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition hover:bg-[#fafafa] focus:outline-none focus:ring-2 focus:ring-[#d7d7d7]"
        >
          <span className="whitespace-nowrap text-left">
            <span className="font-normal text-[#9a9a9a]">Sort by </span>
            <span className="font-semibold text-[#111]">{getSortLabel(sort)}</span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#9a9a9a]" aria-hidden="true" />
        </button>

        {isOpen ? (
          <div
            role="menu"
            aria-label="Sort projects"
            className="absolute left-0 top-[40px] z-20 w-full overflow-hidden rounded-[10px] border border-[#4f4f4b] bg-[#3a3a37] py-1 text-sm text-white shadow-[0_16px_30px_rgba(0,0,0,0.3)]"
          >
            {sortOptions.map((option) => {
              const selected = option.value === sort;

              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => {
                    setIsOpen(false);
                    updateFilters({ sort: option.value });
                  }}
                  className="flex h-8 w-full items-center justify-between px-3.5 text-left transition hover:bg-[#484844] focus:bg-[#484844] focus:outline-none"
                >
                  <span>{option.label}</span>
                  {selected ? <Check className="h-4 w-4 text-[#2f86ff]" strokeWidth={1.9} aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    </form>
  );
}
