"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Search } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

export type LibraryCreatedFilter = "all" | "today" | "7d" | "30d";
export type LibraryStatusFilter = "all" | "PENDING" | "PROCESSING" | "EXTRACTED" | "FAILED";

type LibraryFilterBarProps = {
  query: string;
  created: LibraryCreatedFilter;
  status: LibraryStatusFilter;
};

const SEARCH_DEBOUNCE_MS = 300;

export function LibraryFilterBar({ query, created, status }: LibraryFilterBarProps): JSX.Element {
  const pathname = usePathname();
  const router = useRouter();
  const [searchValue, setSearchValue] = useState(query);

  const updateFilters = useCallback((
    nextValues: Partial<Record<"q" | "created" | "status", string>>,
    options: { replace?: boolean } = {}
  ): void => {
    const params = new URLSearchParams();
    const nextQuery = nextValues.q ?? searchValue;
    const nextCreated = nextValues.created ?? created;
    const nextStatus = nextValues.status ?? status;

    if (nextQuery.trim().length > 0) {
      params.set("q", nextQuery.trim());
    }

    if (nextCreated !== "all") {
      params.set("created", nextCreated);
    }

    if (nextStatus !== "all") {
      params.set("status", nextStatus);
    }

    const search = params.toString();
    const href = search.length > 0 ? `${pathname}?${search}` : pathname;
    if (options.replace) {
      router.replace(href);
      return;
    }

    router.push(href);
  }, [created, pathname, router, searchValue, status]);

  useEffect(() => {
    if (searchValue.trim() === query.trim() || searchValue.trim().length === 0) {
      return;
    }

    const searchTimer = window.setTimeout(() => {
      updateFilters({ q: searchValue }, { replace: true });
    }, SEARCH_DEBOUNCE_MS);

    return () => window.clearTimeout(searchTimer);
  }, [query, searchValue, updateFilters]);

  return (
    <form
      className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        updateFilters({
          q: searchValue,
          created: String(data.get("created") ?? "all"),
          status: String(data.get("status") ?? "all")
        });
      }}
    >
      <label className="relative block w-full sm:w-80">
        <span className="sr-only">Search documents by name or exact ID</span>
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777]" aria-hidden="true" />
        <input
          name="q"
          type="search"
          value={searchValue}
          onChange={(event) => {
            const nextQuery = event.currentTarget.value;
            setSearchValue(nextQuery);

            if (query.trim().length > 0 && nextQuery.trim().length === 0) {
              updateFilters({ q: "" }, { replace: true });
            }
          }}
          placeholder="Search by name or exact ID"
          className="h-8 w-full rounded-lg border border-[#e7e7e7] bg-white pl-9 pr-3 text-sm text-[#1f1f1f] outline-none transition placeholder:text-[#8a8a8a] focus:border-[#c9c9c9] focus:ring-2 focus:ring-[#ececec]"
        />
      </label>

      <label className="relative block w-full sm:w-[150px]">
        <span className="sr-only">Filter by created date</span>
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[#777]">Created</span>
        <select
          name="created"
          value={created}
          onChange={(event) => updateFilters({ created: event.target.value })}
          className="h-8 w-full appearance-none rounded-lg border border-[#e7e7e7] bg-white py-0 pl-[68px] pr-8 text-sm text-[#1f1f1f] outline-none transition focus:border-[#c9c9c9] focus:ring-2 focus:ring-[#ececec]"
        >
          <option value="all">All time</option>
          <option value="today">Today</option>
          <option value="7d">7 days</option>
          <option value="30d">30 days</option>
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777]" aria-hidden="true" />
      </label>

      <label className="relative block w-full sm:w-[132px]">
        <span className="sr-only">Filter by status</span>
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-[#777]">Status</span>
        <select
          name="status"
          value={status}
          onChange={(event) => updateFilters({ status: event.target.value })}
          className="h-8 w-full appearance-none rounded-lg border border-[#e7e7e7] bg-white py-0 pl-[58px] pr-8 text-sm text-[#1f1f1f] outline-none transition focus:border-[#c9c9c9] focus:ring-2 focus:ring-[#ececec]"
        >
          <option value="all">All</option>
          <option value="PENDING">Pending</option>
          <option value="PROCESSING">Processing</option>
          <option value="EXTRACTED">Extracted</option>
          <option value="FAILED">Failed</option>
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#777]" aria-hidden="true" />
      </label>
    </form>
  );
}
