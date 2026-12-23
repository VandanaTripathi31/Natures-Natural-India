import mongoose from "mongoose";
import { BLOG_SLUG_MAX, BLOG_SLUG_PATTERN } from "../utils/blogContent.js";

const CONTENT_MAX = 1_000_000;

function parseBoolean(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  return ["true", "1", "active", "published", "yes"].includes(String(value).toLowerCase());
}

function parseList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value !== "string" || !value.trim()) return [];

  const trimmed = value.trim();
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      // fall through to delimiter parsing
    }
  }
  return trimmed
    .split(/\r?\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

const TEXT_LIMITS = {
  title: 255,
  excerpt: 500,
  author: 120,
  imageAlt: 255,
  metaTitle: 70,
  metaDescription: 255,
  metaKeywords: 255,
};

const FIELD_LABELS = {
  title: "Title",
  excerpt: "Excerpt",
  author: "Author",
  imageAlt: "Image alt text",
  metaTitle: "Meta title",
  metaDescription: "Meta description",
  metaKeywords: "Meta keywords",
};

// Normalises the fields a blog form can send, in place. A field that was not
// sent stays undefined so an update leaves it alone. Returns an error string
// or null.
function normalizeBlogFields(body, { isCreate }) {
  for (const [field, limit] of Object.entries(TEXT_LIMITS)) {
    if (body[field] === undefined) continue;
    body[field] = String(body[field]).replace(/\r\n?/g, "\n").trim();
    if (body[field].length > limit) {
      return `${FIELD_LABELS[field]} cannot exceed ${limit} characters`;
    }
  }

  if (isCreate && !body.title) return "Blog title is required";
  if (!isCreate && body.title !== undefined && !body.title) {
    return "Blog title cannot be empty";
  }

  if (body.slug !== undefined) {
    body.slug = String(body.slug).trim();
    if (body.slug) {
      if (body.slug.length > BLOG_SLUG_MAX) {
        return `URL slug cannot exceed ${BLOG_SLUG_MAX} characters`;
      }
      if (!BLOG_SLUG_PATTERN.test(body.slug)) {
        return "URL slug may only contain letters, numbers, hyphens and underscores";
      }
    }
  }

  if (body.content !== undefined) {
    if (typeof body.content !== "string") return "Blog content must be text";
    if (body.content.length > CONTENT_MAX) return "Blog content is too large";
  }

  if (body.categories !== undefined) {
    const ids = parseList(body.categories);
    if (ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
      return "Invalid category";
    }
    body.categories = [...new Set(ids)];
  }

  if (body.tags !== undefined) {
    const tags = [...new Set(parseList(body.tags))];
    if (tags.length > 30) return "A blog can have at most 30 tags";
    if (tags.some((tag) => tag.length > 60)) return "A tag cannot exceed 60 characters";
    body.tags = tags;
  }

  if (body.isActive !== undefined) body.isActive = parseBoolean(body.isActive, true);
  if (body.removeImage !== undefined) body.removeImage = parseBoolean(body.removeImage, false);

  if (body.publishedAt !== undefined) {
    if (body.publishedAt === "" || body.publishedAt === null) {
      body.publishedAt = null;
    } else {
      const date = new Date(body.publishedAt);
      if (Number.isNaN(date.getTime())) return "Published date is not a valid date";
      body.publishedAt = date;
    }
  }

  return null;
}

export function validateCreateBlog(req, res, next) {
  req.body = req.body ?? {};
  const error = normalizeBlogFields(req.body, { isCreate: true });
  if (error) return res.status(400).json({ message: error });
  return next();
}

export function validateUpdateBlog(req, res, next) {
  req.body = req.body ?? {};
  const error = normalizeBlogFields(req.body, { isCreate: false });
  if (error) return res.status(400).json({ message: error });
  return next();
}

export function validateBlogStatus(req, res, next) {
  if (req.body?.isActive === undefined) {
    return res.status(400).json({ message: "isActive is required" });
  }
  req.body.isActive = parseBoolean(req.body.isActive, true);
  return next();
}

export function validateBlogCategory(req, res, next) {
  const title = String(req.body?.title ?? "").trim();
  if (!title) return res.status(400).json({ message: "Category title is required" });
  if (title.length > 255) {
    return res.status(400).json({ message: "Category title cannot exceed 255 characters" });
  }
  req.body.title = title;
  return next();
}

export function validateBlogId(req, res, next) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ message: "Invalid blog id" });
  }
  return next();
}
