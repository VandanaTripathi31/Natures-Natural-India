"use client";

import { Search, SlidersHorizontal } from "lucide-react";
import type { BlogStatusFilter } from "@/types/blog";

type BlogSearchProps = {
  value: string;
  status: BlogStatusFilter;
  onSearchChange: (value: string) => void;
  onStatusChange: (status: BlogStatusFilter) => void;
  onSubmit: () => void;
  isLoading?: boolean;
};

export default function BlogSearch({
  value,
  status,
  onSearchChange,
  onStatusChange,
  onSubmit,
  isLoading = false,
}: BlogSearchProps) {
  return (
    <form
      onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
      className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center"
    >
      <div className="relative min-w-0 flex-1">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <input
          type="search"
          value={value}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search by title or URL slug…"
          className="admin-input py-2.5 pl-[2.375rem] pr-4 text-sm"
        />
      </div>

      <div className="relative shrink-0">
        <SlidersHorizontal
          className="pointer-events-none absolute left-3.5 top-1/2 h-[15px] w-[15px] -translate-y-1/2 text-[var(--text-muted)]"
          aria-hidden="true"
        />
        <select
          value={status}
          onChange={(e) => onStatusChange(e.target.value as BlogStatusFilter)}
          className="admin-input w-full appearance-none py-2.5 pl-[2.375rem] pr-8 text-sm"
          style={{ backgroundImage: "none", width: "160px" }}
          aria-label="Filter by status"
        >
          <option value="all">All statuses</option>
          <option value="published">Published</option>
          <option value="draft">Draft</option>
        </select>
        <svg
          className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
          viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"
        >
          <path d="M4 6l4 4 4-4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>

      <button type="submit" disabled={isLoading} className="admin-btn-primary shrink-0 py-2.5 text-sm">
        {isLoading ? "Searching…" : "Search"}
      </button>
    </form>
  );
}
