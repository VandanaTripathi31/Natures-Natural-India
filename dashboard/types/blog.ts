export type BlogImage = {
  public_id: string;
  url: string;
};

export type BlogCategoryRef = {
  id: string;
  title: string;
  slug: string;
};

export type Blog = {
  id: string;
  title: string;
  slug: string;
  excerpt: string;
  image: BlogImage | null;
  imageAlt: string;
  author: string;
  categories: BlogCategoryRef[];
  tags: string[];
  metaTitle: string;
  metaDescription: string;
  metaKeywords: string;
  isActive: boolean;
  publishedAt: string | null;
  previousSlugs: string[];
  createdAt: string;
  updatedAt: string;
  // Only present on single-blog responses (GET /api/blogs/:id, create, update).
  content?: string;
};

export type BlogStatusFilter = "all" | "published" | "draft";

export type BlogPagination = {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
};

export type BlogListResponse = {
  blogs: Blog[];
  pagination: BlogPagination;
};

export type BlogQueryParams = {
  page?: number;
  limit?: number;
  search?: string;
  status?: BlogStatusFilter;
};

export type BlogFormValues = {
  title: string;
  slug: string;
  excerpt: string;
  imageAlt: string;
  content: string;
  author: string;
  categories: string[];
  tags: string;
  metaTitle: string;
  metaDescription: string;
  metaKeywords: string;
  isActive: boolean;
  // value for <input type="datetime-local">, "" = not set
  publishedAt: string;
};

export const defaultBlogFormValues: BlogFormValues = {
  title: "",
  slug: "",
  excerpt: "",
  imageAlt: "",
  content: "",
  author: "Natures Natural",
  categories: [],
  tags: "",
  metaTitle: "",
  metaDescription: "",
  metaKeywords: "",
  isActive: true,
  publishedAt: "",
};
