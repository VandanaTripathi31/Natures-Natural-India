"use client";

import { Edit3, Trash2, Newspaper, ExternalLink } from "lucide-react";
import Skeleton from "@/components/admin/ui/Skeleton";
import StatusToggle from "@/components/admin/categories/StatusToggle";
import type { Blog } from "@/types/blog";

type BlogTableProps = {
  blogs: Blog[];
  isLoading?: boolean;
  togglingId?: string | null;
  onEdit: (blog: Blog) => void;
  onDelete: (blog: Blog) => void;
  onToggleStatus: (blog: Blog, isActive: boolean) => void;
};

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.naturesnaturalindia.com";

function formatDate(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function TableSkeleton() {
  return (
    <div className="admin-table-wrap p-5">
      <div className="space-y-4">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="flex items-center gap-4">
            <Skeleton className="h-11 w-11 shrink-0 rounded-xl" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-4 w-44" />
              <Skeleton className="h-3 w-28" />
            </div>
            <Skeleton className="hidden h-5 w-20 rounded-full md:block" />
            <Skeleton className="h-5 w-16 rounded-full" />
            <Skeleton className="h-8 w-[72px] rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function BlogTable({
  blogs,
  isLoading = false,
  togglingId = null,
  onEdit,
  onDelete,
  onToggleStatus,
}: BlogTableProps) {
  if (isLoading) return <TableSkeleton />;

  if (blogs.length === 0) {
    return (
      <div className="admin-card flex flex-col items-center justify-center gap-3 rounded-[1.25rem] border border-dashed px-6 py-16 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface-muted)]">
          <Newspaper className="h-5 w-5 text-[var(--text-muted)]" />
        </span>
        <div>
          <p className="font-display text-base font-semibold text-[var(--text-primary)]">
            No blogs found
          </p>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Try adjusting your search or add a new blog.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-table-wrap">
      <div className="overflow-x-auto">
        <table className="min-w-full">
          <thead>
            <tr
              className="border-b border-[var(--border-strong)]"
              style={{ background: "rgba(47,141,110,0.08)" }}
            >
              <th scope="col" className="px-5 py-3.5 text-left text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Blog</th>
              <th scope="col" className="hidden px-5 py-3.5 text-left text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] xl:table-cell">Slug</th>
              <th scope="col" className="hidden px-5 py-3.5 text-left text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] md:table-cell">Published</th>
              <th scope="col" className="px-5 py-3.5 text-left text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Status</th>
              <th scope="col" className="px-5 py-3.5 text-right text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border)]">
            {blogs.map((blog) => (
              <tr
                key={blog.id}
                className="group transition-colors duration-100 hover:bg-[rgba(47,141,110,0.03)]"
              >
                <td className="px-5 py-4">
                  <div className="flex items-center gap-3.5">
                    <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-[var(--surface-muted)] ring-1 ring-[var(--border)]">
                      {blog.image?.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={blog.image.url}
                          alt={blog.imageAlt || blog.title}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center">
                          <Newspaper className="h-4 w-4 text-[var(--text-muted)]" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="max-w-[220px] truncate text-sm font-semibold text-[var(--text-primary)]" title={blog.title}>
                        {blog.title}
                      </p>
                      <p className="mt-0.5 max-w-[220px] truncate text-xs text-[var(--text-muted)] xl:hidden">
                        {blog.slug}
                      </p>
                    </div>
                  </div>
                </td>

                <td className="hidden px-5 py-4 xl:table-cell">
                  <p className="max-w-[200px] truncate text-sm text-[var(--text-muted)]" title={blog.slug}>
                    {blog.slug}
                  </p>
                </td>

                <td className="hidden px-5 py-4 md:table-cell">
                  <span className="whitespace-nowrap text-sm text-[var(--text-muted)]">
                    {formatDate(blog.publishedAt)}
                  </span>
                </td>

                <td className="px-5 py-4">
                  <div className="flex items-center gap-2.5">
                    <StatusToggle
                      isActive={blog.isActive}
                      disabled={togglingId === blog.id}
                      onChange={(isActive) => onToggleStatus(blog, isActive)}
                    />
                    <span
                      className={[
                        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
                        blog.isActive
                          ? "bg-[rgba(47,141,110,0.1)] text-[var(--brand-leaf)]"
                          : "bg-[var(--surface-muted)] text-[var(--text-muted)]",
                      ].join(" ")}
                    >
                      {blog.isActive ? "Published" : "Draft"}
                    </span>
                  </div>
                </td>

                <td className="px-5 py-4">
                  <div className="flex items-center justify-end gap-2">
                    {blog.isActive && (
                      <a
                        href={`${SITE_URL}/blog/${blog.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-muted)]"
                        aria-label={`View ${blog.title} on the site`}
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        View
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onEdit(blog)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-muted)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => onDelete(blog)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-transparent px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
