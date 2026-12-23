"use client";

import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import toast from "react-hot-toast";
import {
  FileText, ImageIcon, Loader2, Newspaper, Plus, Search, ToggleLeft, Trash2, UploadCloud,
} from "lucide-react";
import AdminModal from "@/components/admin/ui/AdminModal";
import StatusToggle from "@/components/admin/categories/StatusToggle";
import { blogService } from "@/services/blogService";
import type { Blog, BlogCategoryRef, BlogFormValues } from "@/types/blog";
import { defaultBlogFormValues } from "@/types/blog";
import BlogContentEditor from "./BlogContentEditor";

type BlogFormModalProps = {
  open: boolean;
  mode: "create" | "edit";
  blog?: Blog | null;
  isSubmitting?: boolean;
  onClose: () => void;
  onSubmit: (
    values: BlogFormValues,
    image: { file: File | null; remove: boolean; keepPublishedAt: boolean },
  ) => Promise<void>;
};

const labelClass =
  "mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-primary)]";
const sectionHeadingClass =
  "mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]";
const optionalBadge = (
  <span className="ml-auto text-[11px] font-normal text-[var(--text-muted)]">Optional</span>
);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function toLocalInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function Counter({ value, max }: { value: string; max: number }) {
  return (
    <span className={`text-[11px] ${value.length > max ? "text-red-600" : "text-[var(--text-muted)]"}`}>
      {value.length}/{max}
    </span>
  );
}

export default function BlogFormModal({
  open, mode, blog, isSubmitting = false, onClose, onSubmit,
}: BlogFormModalProps) {
  const [fullBlog, setFullBlog] = useState<Blog | null>(null);
  const [loadError, setLoadError] = useState("");
  const [categories, setCategories] = useState<BlogCategoryRef[]>([]);
  const [newCategory, setNewCategory] = useState("");
  const [addingCategory, setAddingCategory] = useState(false);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState("");
  const [removeImage, setRemoveImage] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const contentReady = mode === "create" || fullBlog !== null;

  const { register, handleSubmit, reset, watch, setValue, formState: { errors } } =
    useForm<BlogFormValues>({ defaultValues: defaultBlogFormValues });

  const content = watch("content");
  const isActive = watch("isActive");
  const selectedCategories = watch("categories");
  const metaTitle = watch("metaTitle");
  const metaDescription = watch("metaDescription");
  const slug = watch("slug");

  useEffect(() => {
    if (!open) return;
    blogService
      .listCategories()
      .then((data) => setCategories(data.categories))
      .catch(() => setCategories([]));
  }, [open]);

  // Edit mode loads the FULL post (list rows carry no content). Saving stays
  // disabled until it has loaded, so a half-loaded form can never overwrite
  // the stored article.
  useEffect(() => {
    if (!open || mode !== "edit" || !blog) {
      setFullBlog(null);
      setLoadError("");
      return;
    }
    let cancelled = false;
    setFullBlog(null);
    setLoadError("");
    blogService
      .getById(blog.id)
      .then((data) => { if (!cancelled) setFullBlog(data.blog); })
      .catch((error) => {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Failed to load blog");
      });
    return () => { cancelled = true; };
  }, [open, mode, blog]);

  useEffect(() => {
    if (!open) return;
    setImageFile(null);
    setRemoveImage(false);
    if (mode === "edit") {
      if (!fullBlog) return;
      reset({
        title: fullBlog.title,
        slug: fullBlog.slug,
        excerpt: fullBlog.excerpt,
        imageAlt: fullBlog.imageAlt,
        content: fullBlog.content ?? "",
        author: fullBlog.author,
        categories: fullBlog.categories.map((c) => c.id),
        tags: fullBlog.tags.join(", "),
        metaTitle: fullBlog.metaTitle,
        metaDescription: fullBlog.metaDescription,
        metaKeywords: fullBlog.metaKeywords,
        isActive: fullBlog.isActive,
        publishedAt: toLocalInput(fullBlog.publishedAt),
      });
    } else {
      reset(defaultBlogFormValues);
    }
  }, [open, mode, fullBlog, reset]);

  useEffect(() => {
    if (!imageFile) { setImagePreview(""); return; }
    const url = URL.createObjectURL(imageFile);
    setImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);

  function onPickImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return void toast.error("Choose an image file (JPG, PNG, WebP…)");
    if (file.size > MAX_IMAGE_BYTES) return void toast.error("Image must be 5 MB or smaller");
    setImageFile(file);
    setRemoveImage(false);
  }

  function toggleCategory(id: string) {
    const next = selectedCategories.includes(id)
      ? selectedCategories.filter((c) => c !== id)
      : [...selectedCategories, id];
    setValue("categories", next, { shouldDirty: true });
  }

  async function addCategory() {
    const title = newCategory.trim();
    if (!title) return;
    setAddingCategory(true);
    try {
      const { category } = await blogService.createCategory(title);
      setCategories((c) => [...c, category]);
      setValue("categories", [...selectedCategories, category.id], { shouldDirty: true });
      setNewCategory("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to add category");
    } finally {
      setAddingCategory(false);
    }
  }

  const currentImage = mode === "edit" && !removeImage ? fullBlog?.image : null;
  const shownImage = imagePreview || currentImage?.url || "";
  const slugChanged = mode === "edit" && fullBlog && slug.trim() && slug.trim() !== fullBlog.slug;

  return (
    <AdminModal
      open={open}
      title={mode === "create" ? "Add blog" : "Edit blog"}
      description="Published blogs appear on the public /blog page; drafts stay hidden."
      onClose={onClose}
      size="xl"
    >
      {mode === "edit" && !contentReady && (
        <p
          role="status"
          className={`mb-4 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${
            loadError
              ? "border-red-200 bg-red-50 text-red-700"
              : "border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)]"
          }`}
        >
          {!loadError && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {loadError
            ? `Could not load the full blog (${loadError}). Close and reopen to retry — saving is disabled so existing content is never overwritten.`
            : "Loading blog content…"}
        </p>
      )}
      <form
        onSubmit={handleSubmit(async (values) => {
          await onSubmit(values, {
            file: imageFile,
            remove: removeImage && !imageFile,
            keepPublishedAt:
              mode === "edit" &&
              fullBlog !== null &&
              values.publishedAt === toLocalInput(fullBlog.publishedAt),
          });
        })}
        className="space-y-6"
      >
        {/* ── Basic info ── */}
        <div>
          <p className={sectionHeadingClass}>
            <Newspaper className="h-3.5 w-3.5" aria-hidden="true" />
            Basic info
          </p>
          <div className="space-y-4">
            <div>
              <label className={labelClass}>
                Title
                <span className="ml-auto text-red-500" aria-hidden="true">*</span>
              </label>
              <input
                placeholder="e.g. Benefits of Cold-Pressed Castor Oil"
                className="admin-input"
                {...register("title", {
                  required: "Title is required",
                  maxLength: { value: 255, message: "Title cannot exceed 255 characters" },
                })}
              />
              {errors.title && <p className="mt-1.5 text-xs text-red-600">{errors.title.message}</p>}
            </div>

            <div>
              <label className={labelClass}>
                URL slug
                {optionalBadge}
              </label>
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-xs text-[var(--text-muted)]">/blog/</span>
                <input
                  placeholder={mode === "create" ? "auto-generated from the title" : ""}
                  className="admin-input"
                  {...register("slug", {
                    pattern: {
                      value: /^[A-Za-z0-9][A-Za-z0-9_-]*$/,
                      message: "Use letters, numbers, hyphens and underscores only",
                    },
                    maxLength: { value: 200, message: "Slug cannot exceed 200 characters" },
                  })}
                />
              </div>
              {errors.slug && <p className="mt-1.5 text-xs text-red-600">{errors.slug.message}</p>}
              {slugChanged ? (
                <p className="mt-1.5 text-xs text-amber-700">
                  Changing the slug moves this post to a new URL. The old URL (/blog/{fullBlog?.slug})
                  will redirect permanently to the new one.
                </p>
              ) : mode === "edit" ? (
                <p className="mt-1.5 text-xs text-[var(--text-muted)]">
                  Keep this unchanged to preserve the post&apos;s current URL and search ranking.
                </p>
              ) : null}
            </div>

            <div>
              <label className={labelClass}>
                Excerpt
                {optionalBadge}
                <Counter value={watch("excerpt")} max={500} />
              </label>
              <textarea
                rows={3}
                placeholder="Short summary shown on the blog list"
                className="admin-input resize-y"
                {...register("excerpt", { maxLength: { value: 500, message: "Excerpt cannot exceed 500 characters" } })}
              />
              {errors.excerpt && <p className="mt-1.5 text-xs text-red-600">{errors.excerpt.message}</p>}
            </div>
          </div>
        </div>

        {/* ── Featured image ── */}
        <div>
          <p className={sectionHeadingClass}>
            <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
            Featured image
          </p>
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="flex h-32 w-full shrink-0 items-center justify-center overflow-hidden rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface-muted)] sm:w-48">
              {shownImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shownImage} alt="Featured preview" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
              ) : (
                <ImageIcon className="h-6 w-6 text-[var(--text-muted)]" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap gap-2">
                <button type="button" className="admin-btn-secondary inline-flex items-center gap-2" onClick={() => fileRef.current?.click()} disabled={isSubmitting}>
                  <UploadCloud className="h-4 w-4" aria-hidden="true" />
                  {shownImage ? "Replace image" : "Upload image"}
                </button>
                {(imageFile || currentImage) && (
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => (imageFile ? setImageFile(null) : setRemoveImage(true))}
                    className="inline-flex items-center gap-2 rounded-xl border border-red-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    {imageFile ? "Discard new image" : "Remove image"}
                  </button>
                )}
              </div>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPickImage} />
              <p className="text-xs text-[var(--text-muted)]">JPG, PNG or WebP, up to 5 MB. Shown on the blog list and at the top of the article.</p>
              <div>
                <label className={labelClass}>Image alt text {optionalBadge}</label>
                <input placeholder="Describe the image for accessibility and SEO" className="admin-input" {...register("imageAlt", { maxLength: { value: 255, message: "Alt text cannot exceed 255 characters" } })} />
                {errors.imageAlt && <p className="mt-1.5 text-xs text-red-600">{errors.imageAlt.message}</p>}
              </div>
            </div>
          </div>
        </div>

        {/* ── Content ── */}
        <div>
          <p className={sectionHeadingClass}>
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Content
          </p>
          <BlogContentEditor
            value={content}
            onChange={(html) => setValue("content", html, { shouldDirty: true })}
            disabled={isSubmitting || !contentReady}
          />
        </div>

        {/* ── Details ── */}
        <div>
          <p className={sectionHeadingClass}>
            <Newspaper className="h-3.5 w-3.5" aria-hidden="true" />
            Details
          </p>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelClass}>Author {optionalBadge}</label>
                <input className="admin-input" {...register("author", { maxLength: { value: 120, message: "Author cannot exceed 120 characters" } })} />
              </div>
              <div>
                <label className={labelClass}>Tags {optionalBadge}</label>
                <input placeholder="castor oil, hair care" className="admin-input" {...register("tags")} />
              </div>
            </div>
            <div>
              <label className={labelClass}>Categories {optionalBadge}</label>
              <div className="flex flex-wrap gap-2">
                {categories.length === 0 && (
                  <span className="text-xs text-[var(--text-muted)]">No categories yet — add one below.</span>
                )}
                {categories.map((c) => {
                  const on = selectedCategories.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggleCategory(c.id)}
                      className={[
                        "rounded-full border px-3 py-1 text-xs font-medium transition",
                        on
                          ? "border-[var(--brand-leaf)] bg-[rgba(47,141,110,0.12)] text-[var(--brand-leaf)]"
                          : "border-[var(--border-strong)] text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]",
                      ].join(" ")}
                    >
                      {c.title}
                    </button>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addCategory(); } }}
                  placeholder="New category name"
                  className="admin-input py-2 text-sm"
                />
                <button type="button" onClick={addCategory} disabled={addingCategory || !newCategory.trim()} className="admin-btn-secondary inline-flex shrink-0 items-center gap-1.5">
                  {addingCategory ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Add
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ── SEO ── */}
        <div>
          <p className={sectionHeadingClass}>
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            SEO metadata
          </p>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className={labelClass}>Meta title <Counter value={metaTitle} max={70} /></label>
                <input placeholder="Defaults to the title" className="admin-input" {...register("metaTitle", { maxLength: { value: 70, message: "Meta title cannot exceed 70 characters" } })} />
                {errors.metaTitle && <p className="mt-1.5 text-xs text-red-600">{errors.metaTitle.message}</p>}
              </div>
              <div>
                <label className={labelClass}>Meta keywords {optionalBadge}</label>
                <input placeholder="keyword1, keyword2" className="admin-input" {...register("metaKeywords", { maxLength: { value: 255, message: "Meta keywords cannot exceed 255 characters" } })} />
                {errors.metaKeywords && <p className="mt-1.5 text-xs text-red-600">{errors.metaKeywords.message}</p>}
              </div>
            </div>
            <div>
              <label className={labelClass}>Meta description <Counter value={metaDescription} max={255} /></label>
              <textarea rows={2} placeholder="Defaults to the excerpt" className="admin-input resize-none" {...register("metaDescription", { maxLength: { value: 255, message: "Meta description cannot exceed 255 characters" } })} />
              {errors.metaDescription && <p className="mt-1.5 text-xs text-red-600">{errors.metaDescription.message}</p>}
            </div>
          </div>
        </div>

        {/* ── Publishing ── */}
        <div>
          <p className={sectionHeadingClass}>
            <ToggleLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Publishing
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] px-4 py-3.5">
              <div>
                <p className="text-[13px] font-medium text-[var(--text-primary)]">{isActive ? "Published" : "Draft"}</p>
                <p className="text-xs text-[var(--text-muted)]">{isActive ? "Visible on the public site" : "Hidden from the public site"}</p>
              </div>
              <StatusToggle isActive={isActive} disabled={isSubmitting} onChange={(v) => setValue("isActive", v, { shouldDirty: true })} />
            </div>
            <div>
              <label className={labelClass}>Published date {optionalBadge}</label>
              <input type="datetime-local" className="admin-input" {...register("publishedAt")} />
              <p className="mt-1.5 text-xs text-[var(--text-muted)]">Blank = set automatically when first published. Shown on the post; it does not schedule publishing.</p>
            </div>
          </div>
        </div>

        {/* ── Footer ── */}
        <div className="flex items-center justify-end gap-3 border-t border-[var(--border)] pt-4">
          <button type="button" onClick={onClose} disabled={isSubmitting} className="admin-btn-secondary">Cancel</button>
          <button type="submit" disabled={isSubmitting || !contentReady} className="admin-btn-primary inline-flex min-w-[130px] items-center justify-center gap-2">
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {mode === "create" ? "Create blog" : "Save changes"}
          </button>
        </div>
      </form>
    </AdminModal>
  );
}
