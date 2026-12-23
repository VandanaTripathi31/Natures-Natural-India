import type {
  Blog,
  BlogCategoryRef,
  BlogFormValues,
  BlogImage,
  BlogListResponse,
  BlogQueryParams,
} from "@/types/blog";

function buildQueryString(params: BlogQueryParams = {}) {
  const searchParams = new URLSearchParams();
  if (params.page) searchParams.set("page", String(params.page));
  if (params.limit) searchParams.set("limit", String(params.limit));
  if (params.search) searchParams.set("search", params.search);
  if (params.status && params.status !== "all") searchParams.set("status", params.status);
  const query = searchParams.toString();
  return query ? `?${query}` : "";
}

export type BlogImageChange = {
  file?: File | null;
  remove?: boolean;
  // Edit only: the published date was not touched, so leave the stored value
  // (the date input has minute precision and would otherwise round it).
  keepPublishedAt?: boolean;
};

function buildBlogFormData(values: BlogFormValues, image: BlogImageChange = {}) {
  const formData = new FormData();

  formData.append("title", values.title);
  formData.append("slug", values.slug);
  formData.append("excerpt", values.excerpt);
  formData.append("imageAlt", values.imageAlt);
  formData.append("content", values.content);
  formData.append("author", values.author);
  formData.append("categories", JSON.stringify(values.categories));
  formData.append("tags", values.tags);
  formData.append("metaTitle", values.metaTitle);
  formData.append("metaDescription", values.metaDescription);
  formData.append("metaKeywords", values.metaKeywords);
  formData.append("isActive", String(values.isActive));
  // datetime-local has no zone: send an ISO instant so the server stores what
  // the admin meant in their own time zone.
  if (!image.keepPublishedAt) {
    formData.append(
      "publishedAt",
      values.publishedAt ? new Date(values.publishedAt).toISOString() : "",
    );
  }

  if (image.file) formData.append("image", image.file);
  else if (image.remove) formData.append("removeImage", "true");

  return formData;
}

async function handleResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      typeof data.message === "string" ? data.message : "Something went wrong",
    );
  }
  return data as T;
}

export const blogService = {
  async list(params: BlogQueryParams = {}) {
    const response = await fetch(`/api/blogs${buildQueryString(params)}`);
    return handleResponse<BlogListResponse>(response);
  },

  async getById(id: string) {
    const response = await fetch(`/api/blogs/${id}`);
    return handleResponse<{ blog: Blog }>(response);
  },

  async create(values: BlogFormValues, image: BlogImageChange = {}) {
    const response = await fetch("/api/blogs", {
      method: "POST",
      body: buildBlogFormData(values, image),
    });
    return handleResponse<{ message: string; blog: Blog }>(response);
  },

  async update(id: string, values: BlogFormValues, image: BlogImageChange = {}) {
    const response = await fetch(`/api/blogs/${id}`, {
      method: "PUT",
      body: buildBlogFormData(values, image),
    });
    return handleResponse<{ message: string; blog: Blog }>(response);
  },

  async updateStatus(id: string, isActive: boolean) {
    const response = await fetch(`/api/blogs/${id}/status`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive }),
    });
    return handleResponse<{ message: string; blog: Blog }>(response);
  },

  async remove(id: string) {
    const response = await fetch(`/api/blogs/${id}`, { method: "DELETE" });
    return handleResponse<{
      message: string;
      images?: { deleted: number; keptInUse: number; failed: number };
    }>(response);
  },

  async uploadContentImage(file: File) {
    const formData = new FormData();
    formData.append("image", file);
    const response = await fetch("/api/blogs/images", { method: "POST", body: formData });
    return handleResponse<{ image: BlogImage }>(response);
  },

  async listCategories() {
    const response = await fetch("/api/blogs/categories");
    return handleResponse<{ categories: BlogCategoryRef[] }>(response);
  },

  async createCategory(title: string) {
    const response = await fetch("/api/blogs/categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    return handleResponse<{ message: string; category: BlogCategoryRef }>(response);
  },
};
