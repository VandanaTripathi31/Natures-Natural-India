"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, Newspaper } from "lucide-react";
import toast from "react-hot-toast";
import BlogSearch from "@/components/admin/blogs/BlogSearch";
import BlogTable from "@/components/admin/blogs/BlogTable";
import BlogFormModal from "@/components/admin/blogs/BlogFormModal";
import DeleteBlogModal from "@/components/admin/blogs/DeleteBlogModal";
import AdminPagination from "@/components/admin/ui/AdminPagination";
import { blogService } from "@/services/blogService";
import type { Blog, BlogFormValues, BlogPagination, BlogStatusFilter } from "@/types/blog";

export default function BlogsPage() {
  const [blogs, setBlogs] = useState<Blog[]>([]);
  const [pagination, setPagination] = useState<BlogPagination>({
    page: 1, limit: 10, total: 0, totalPages: 1,
  });
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<BlogStatusFilter>("all");
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<"create" | "edit">("create");
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [selectedBlog, setSelectedBlog] = useState<Blog | null>(null);

  const fetchBlogs = useCallback(async () => {
    setIsLoading(true);
    try {
      const data = await blogService.list({
        page: pagination.page,
        limit: pagination.limit,
        search: searchQuery,
        status: statusFilter,
      });
      setBlogs(data.blogs);
      setPagination(data.pagination);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load blogs");
    } finally {
      setIsLoading(false);
    }
  }, [pagination.page, pagination.limit, searchQuery, statusFilter]);

  useEffect(() => { fetchBlogs(); }, [fetchBlogs]);

  async function handleFormSubmit(
    values: BlogFormValues,
    image: { file: File | null; remove: boolean; keepPublishedAt: boolean },
  ) {
    setIsSubmitting(true);
    try {
      if (formMode === "create") {
        await blogService.create(values, image);
        toast.success("Blog created successfully");
      } else if (selectedBlog) {
        await blogService.update(selectedBlog.id, values, image);
        toast.success("Blog updated successfully");
      }
      setIsFormOpen(false);
      setSelectedBlog(null);
      if (formMode === "create" && pagination.page !== 1) {
        setPagination((c) => ({ ...c, page: 1 }));
      } else {
        await fetchBlogs();
      }
    } catch (error) {
      // The modal stays open so nothing the admin typed is lost.
      toast.error(error instanceof Error ? error.message : "Failed to save blog");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleDeleteConfirm() {
    if (!selectedBlog) return;
    setIsDeleting(true);
    try {
      await blogService.remove(selectedBlog.id);
      toast.success("Blog deleted successfully");
      setIsDeleteOpen(false);
      setSelectedBlog(null);
      if (blogs.length === 1 && pagination.page > 1) {
        setPagination((c) => ({ ...c, page: c.page - 1 }));
      } else {
        await fetchBlogs();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to delete blog");
    } finally {
      setIsDeleting(false);
    }
  }

  async function handleToggleStatus(blog: Blog, isActive: boolean) {
    setTogglingId(blog.id);
    try {
      await blogService.updateStatus(blog.id, isActive);
      toast.success(isActive ? "Blog published" : "Blog moved to drafts");
      await fetchBlogs();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update status");
    } finally {
      setTogglingId(null);
    }
  }

  return (
    <div className="space-y-6 px-1 pb-8 pt-1">
      <section className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div
            className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
            style={{ background: "var(--gradient-primary)" }}
            aria-hidden="true"
          >
            <Newspaper className="h-5 w-5 text-white" />
          </div>
          <div>
            <h2 className="font-display text-2xl font-semibold text-[var(--text-primary)]">Blogs</h2>
            <p className="mt-0.5 text-sm text-[var(--text-muted)]">
              Create, edit, publish and remove blog articles.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => { setFormMode("create"); setSelectedBlog(null); setIsFormOpen(true); }}
          className="admin-btn-primary inline-flex shrink-0 items-center gap-2"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add blog
        </button>
      </section>

      {!isLoading && pagination.total > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
            <Newspaper className="h-3.5 w-3.5 text-[var(--brand-leaf)]" aria-hidden="true" />
            {pagination.total} {pagination.total === 1 ? "blog" : "blogs"} total
          </span>
          {statusFilter !== "all" && (
            <span className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)]">
              Filtered: <span className="font-semibold text-[var(--text-primary)]">{statusFilter}</span>
            </span>
          )}
        </div>
      )}

      <section className="admin-card rounded-[1.25rem] px-5 py-4">
        <BlogSearch
          value={searchInput}
          status={statusFilter}
          onSearchChange={setSearchInput}
          onStatusChange={(status) => { setStatusFilter(status); setPagination((c) => ({ ...c, page: 1 })); }}
          onSubmit={() => { setSearchQuery(searchInput.trim()); setPagination((c) => ({ ...c, page: 1 })); }}
          isLoading={isLoading}
        />
      </section>

      <BlogTable
        blogs={blogs}
        isLoading={isLoading}
        togglingId={togglingId}
        onEdit={(blog) => { setFormMode("edit"); setSelectedBlog(blog); setIsFormOpen(true); }}
        onDelete={(blog) => { setSelectedBlog(blog); setIsDeleteOpen(true); }}
        onToggleStatus={handleToggleStatus}
      />

      <AdminPagination
        page={pagination.page}
        totalPages={pagination.totalPages}
        total={pagination.total}
        label="blogs"
        isLoading={isLoading}
        onPrevious={() => setPagination((c) => ({ ...c, page: c.page - 1 }))}
        onNext={() => setPagination((c) => ({ ...c, page: c.page + 1 }))}
      />

      <BlogFormModal
        open={isFormOpen}
        mode={formMode}
        blog={selectedBlog}
        isSubmitting={isSubmitting}
        onClose={() => { setIsFormOpen(false); setSelectedBlog(null); }}
        onSubmit={handleFormSubmit}
      />

      <DeleteBlogModal
        open={isDeleteOpen}
        blog={selectedBlog}
        isDeleting={isDeleting}
        onClose={() => { setIsDeleteOpen(false); setSelectedBlog(null); }}
        onConfirm={handleDeleteConfirm}
      />
    </div>
  );
}
