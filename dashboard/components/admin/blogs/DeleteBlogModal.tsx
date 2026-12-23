"use client";

import { Loader2 } from "lucide-react";
import AdminModal from "@/components/admin/ui/AdminModal";
import type { Blog } from "@/types/blog";

type DeleteBlogModalProps = {
  open: boolean;
  blog: Blog | null;
  isDeleting?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
};

export default function DeleteBlogModal({
  open,
  blog,
  isDeleting = false,
  onClose,
  onConfirm,
}: DeleteBlogModalProps) {
  if (!blog) return null;

  return (
    <AdminModal open={open} title="Delete blog" onClose={onClose} size="md">
      <p className="text-sm text-[var(--text-muted)]">
        Permanently delete{" "}
        <span className="font-medium text-[var(--text-primary)]">{blog.title}</span>?
        Its URL (<span className="break-all">/blog/{blog.slug}</span>) will stop working.
        Images uploaded for this post are removed only if no other page uses them.
        This cannot be undone. To hide a post without deleting it, set it to draft instead.
      </p>
      <div className="mt-6 flex justify-end gap-3">
        <button type="button" onClick={onClose} disabled={isDeleting} className="admin-btn-secondary">
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={isDeleting}
          className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60"
        >
          {isDeleting && <Loader2 className="h-4 w-4 animate-spin" />}
          Delete blog
        </button>
      </div>
    </AdminModal>
  );
}
