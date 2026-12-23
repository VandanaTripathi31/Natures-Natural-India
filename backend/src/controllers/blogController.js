import Blog from "../models/Blog.js";
import BlogCategory from "../models/BlogCategory.js";
import Product from "../models/Product.js";
import Category from "../models/Category.js";
import {
  deleteImage as cloudinaryDeleteImage,
  uploadImageBuffer as cloudinaryUploadImageBuffer,
} from "../../utils/cloudinaryUpload.js";
import {
  BLOG_CONTENT_IMAGE_FOLDER,
  BLOG_FEATURED_IMAGE_FOLDER,
  createUniqueBlogSlug,
  escapeRegExp,
  findSlugOwner,
  isImageReferencedElsewhere,
  ownedContentImages,
  sameContent,
  sanitizeBlogContent,
  slugFromTitle,
} from "../utils/blogContent.js";

// Admin blog management. The public blog API (publicBlogController.js) is
// untouched by anything in here except for the additive fields it now also
// returns; nothing here changes how existing posts are read or rendered.
//
// Built as a factory so the database models and the Cloudinary calls can be
// swapped in tests; the exported handlers use the real ones.

function formatCategory(category) {
  if (!category || !category._id) return null;
  return {
    id: category._id.toString(),
    title: category.title,
    slug: category.slug,
    ...(category.isActive !== undefined && { isActive: category.isActive }),
  };
}

function formatImage(image) {
  if (!image?.url) return null;
  return { public_id: image.public_id ?? "", url: image.url };
}

export function formatBlog(blog, { includeContent = false } = {}) {
  return {
    id: blog._id.toString(),
    title: blog.title,
    slug: blog.slug,
    excerpt: blog.excerpt ?? "",
    image: formatImage(blog.image),
    imageAlt: blog.imageAlt ?? "",
    author: blog.author ?? "",
    categories: (blog.categories ?? []).map(formatCategory).filter(Boolean),
    tags: blog.tags ?? [],
    metaTitle: blog.metaTitle ?? "",
    metaDescription: blog.metaDescription ?? "",
    metaKeywords: blog.metaKeywords ?? "",
    isActive: Boolean(blog.isActive),
    publishedAt: blog.publishedAt ?? null,
    previousSlugs: blog.previousSlugs ?? [],
    createdAt: blog.createdAt,
    updatedAt: blog.updatedAt,
    ...(includeContent && { content: blog.content ?? "" }),
  };
}

function serverError(res, message, error) {
  return res.status(500).json({ message, error: error?.message });
}

export function createBlogHandlers(deps = {}) {
  const {
    BlogModel = Blog,
    BlogCategoryModel = BlogCategory,
    ProductModel = Product,
    CategoryModel = Category,
    uploadImageBuffer = cloudinaryUploadImageBuffer,
    deleteImage = cloudinaryDeleteImage,
    log = console,
  } = deps;

  // Deletes a Cloudinary image only when it has a Cloudinary public_id AND no
  // other blog, article body, product or category still refers to it.
  // Returns "deleted" | "kept-in-use" | "skipped" | "failed". Never throws.
  async function deleteImageIfUnused(image, excludeBlogId = null) {
    const publicId = image?.public_id;
    if (!publicId) return "skipped"; // legacy / external image: not ours to delete
    try {
      const inUse = await isImageReferencedElsewhere(
        { Blog: BlogModel, Product: ProductModel, Category: CategoryModel },
        { publicId, url: image.url },
        excludeBlogId,
      );
      if (inUse) return "kept-in-use";
      await deleteImage(publicId);
      return "deleted";
    } catch (error) {
      log.error?.(`[blog] could not remove image ${publicId}: ${error.message}`);
      return "failed";
    }
  }

  async function resolveCategoryIds(ids) {
    if (!ids?.length) return [];
    const found = await BlogCategoryModel.find({ _id: { $in: ids } }).select("_id");
    if (found.length !== ids.length) return null;
    return found.map((c) => c._id);
  }

  async function getBlogs(req, res) {
    try {
      const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
      const limit = Math.min(Math.max(Number.parseInt(req.query.limit, 10) || 10, 1), 50);
      const search = req.query.search?.trim() ?? "";
      const status = req.query.status ?? "all";
      const skip = (page - 1) * limit;

      const filter = {};
      if (search) {
        const regex = new RegExp(escapeRegExp(search), "i");
        filter.$or = [{ title: regex }, { slug: regex }];
      }
      if (status === "published") filter.isActive = true;
      else if (status === "draft") filter.isActive = false;

      const [blogs, total] = await Promise.all([
        BlogModel.find(filter)
          .populate({ path: "categories", select: "title slug" })
          .sort({ publishedAt: -1, createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select("-content"),
        BlogModel.countDocuments(filter),
      ]);

      return res.status(200).json({
        blogs: blogs.map((blog) => formatBlog(blog)),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) || 1 },
      });
    } catch (error) {
      return serverError(res, "Failed to fetch blogs", error);
    }
  }

  async function getBlogById(req, res) {
    try {
      const blog = await BlogModel.findById(req.params.id).populate({
        path: "categories",
        select: "title slug",
      });
      if (!blog) return res.status(404).json({ message: "Blog not found" });
      return res.status(200).json({ blog: formatBlog(blog, { includeContent: true }) });
    } catch (error) {
      return serverError(res, "Failed to fetch blog", error);
    }
  }

  async function createBlog(req, res) {
    let uploaded = null;
    try {
      const body = req.body;

      const categories = await resolveCategoryIds(body.categories);
      if (categories === null) {
        return res.status(400).json({ message: "One or more selected categories no longer exist" });
      }

      let slug;
      if (body.slug) {
        const owner = await findSlugOwner(BlogModel, body.slug);
        if (owner) {
          return res.status(409).json({
            message: `Another blog already uses this URL slug (/blog/${owner.slug})`,
          });
        }
        slug = body.slug;
      } else {
        slug = await createUniqueBlogSlug(BlogModel, slugFromTitle(body.title));
      }

      if (req.file) uploaded = await uploadImageBuffer(req.file.buffer, BLOG_FEATURED_IMAGE_FOLDER);

      const isActive = body.isActive ?? true;
      const content = sanitizeBlogContent(body.content ?? "");

      try {
        const blog = await BlogModel.create({
          title: body.title,
          slug,
          content,
          excerpt: body.excerpt ?? "",
          image: uploaded ?? undefined,
          imageAlt: body.imageAlt ?? "",
          author: body.author || undefined,
          categories,
          tags: body.tags ?? [],
          metaTitle: body.metaTitle ?? "",
          metaDescription: body.metaDescription ?? "",
          metaKeywords: body.metaKeywords ?? "",
          isActive,
          publishedAt: body.publishedAt ?? (isActive ? new Date() : undefined),
        });
        const fresh = await BlogModel.findById(blog._id).populate({
          path: "categories",
          select: "title slug",
        });

        return res.status(201).json({
          message: "Blog created successfully",
          blog: formatBlog(fresh ?? blog, { includeContent: true }),
        });
      } catch (createError) {
        if (uploaded?.public_id) await deleteImageIfUnused(uploaded).catch(() => {});
        throw createError;
      }
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ message: "Another blog already uses this URL slug" });
      }
      if (error.name === "ValidationError") {
        return res.status(400).json({ message: error.message });
      }
      return serverError(res, "Failed to create blog", error);
    }
  }

  async function updateBlog(req, res) {
    let uploaded = null;
    try {
      const blog = await BlogModel.findById(req.params.id);
      if (!blog) return res.status(404).json({ message: "Blog not found" });

      const body = req.body;
      const previousImage = blog.image?.url
        ? { public_id: blog.image.public_id ?? "", url: blog.image.url }
        : null;

      if (body.categories !== undefined) {
        const categories = await resolveCategoryIds(body.categories);
        if (categories === null) {
          return res.status(400).json({ message: "One or more selected categories no longer exist" });
        }
        blog.categories = categories;
      }

      // Slug: only changes when the admin typed a different one. The URL the
      // post had before is remembered so it keeps working (permanent redirect).
      if (body.slug && body.slug !== blog.slug) {
        const owner = await findSlugOwner(BlogModel, body.slug, blog._id);
        if (owner) {
          return res.status(409).json({
            message: `Another blog already uses this URL slug (/blog/${owner.slug})`,
          });
        }
        const history = new Set(blog.previousSlugs ?? []);
        history.add(blog.slug);
        history.delete(body.slug);
        blog.previousSlugs = [...history];
        blog.slug = body.slug;
      }

      for (const field of ["title", "excerpt", "imageAlt", "author", "metaTitle", "metaDescription", "metaKeywords"]) {
        if (body[field] !== undefined) blog[field] = body[field];
      }
      if (body.tags !== undefined) blog.tags = body.tags;

      // Article HTML is only rewritten when the admin actually changed it, so
      // opening and re-saving an old post never re-serialises its markup.
      if (body.content !== undefined && !sameContent(body.content, blog.content)) {
        blog.content = sanitizeBlogContent(body.content);
      }

      if (body.isActive !== undefined) {
        blog.isActive = body.isActive;
        if (blog.isActive && !blog.publishedAt && body.publishedAt === undefined) {
          blog.publishedAt = new Date();
        }
      }
      if (body.publishedAt !== undefined) blog.publishedAt = body.publishedAt ?? undefined;

      let imageChanged = false;
      if (req.file) {
        uploaded = await uploadImageBuffer(req.file.buffer, BLOG_FEATURED_IMAGE_FOLDER);
        blog.image = uploaded;
        imageChanged = true;
      } else if (body.removeImage) {
        blog.image = undefined;
        imageChanged = true;
      }

      try {
        await blog.save();
      } catch (saveError) {
        if (uploaded?.public_id) await deleteImageIfUnused(uploaded).catch(() => {});
        throw saveError;
      }

      // The old featured image is removed only after the new state is saved,
      // and only if nothing else refers to it.
      if (imageChanged && previousImage && previousImage.public_id !== uploaded?.public_id) {
        await deleteImageIfUnused(previousImage, blog._id);
      }

      const fresh = await BlogModel.findById(blog._id).populate({
        path: "categories",
        select: "title slug",
      });
      return res.status(200).json({
        message: "Blog updated successfully",
        blog: formatBlog(fresh ?? blog, { includeContent: true }),
      });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ message: "Another blog already uses this URL slug" });
      }
      if (error.name === "ValidationError") {
        return res.status(400).json({ message: error.message });
      }
      return serverError(res, "Failed to update blog", error);
    }
  }

  async function toggleBlogStatus(req, res) {
    try {
      const blog = await BlogModel.findById(req.params.id);
      if (!blog) return res.status(404).json({ message: "Blog not found" });

      blog.isActive = req.body.isActive;
      if (blog.isActive && !blog.publishedAt) blog.publishedAt = new Date();
      await blog.save();

      return res.status(200).json({
        message: blog.isActive ? "Blog published" : "Blog moved to drafts",
        blog: formatBlog(blog),
      });
    } catch (error) {
      return serverError(res, "Failed to update blog status", error);
    }
  }

  async function deleteBlog(req, res) {
    try {
      const blog = await BlogModel.findById(req.params.id);
      if (!blog) return res.status(404).json({ message: "Blog not found" });

      // Images this post owns: the featured image plus any article image that
      // was uploaded through this editor. Legacy / external images are never
      // candidates.
      const candidates = [];
      if (blog.image?.public_id) {
        candidates.push({ public_id: blog.image.public_id, url: blog.image.url });
      }
      for (const img of ownedContentImages(blog.content)) {
        if (!candidates.some((c) => c.public_id === img.publicId)) {
          candidates.push({ public_id: img.publicId, url: img.url });
        }
      }

      await blog.deleteOne();

      // Only after the record is gone: remove each image nothing else uses.
      const images = { deleted: 0, keptInUse: 0, failed: 0 };
      for (const image of candidates) {
        const outcome = await deleteImageIfUnused(image);
        if (outcome === "deleted") images.deleted += 1;
        else if (outcome === "kept-in-use") images.keptInUse += 1;
        else if (outcome === "failed") images.failed += 1;
      }

      return res.status(200).json({ message: "Blog deleted successfully", images });
    } catch (error) {
      return serverError(res, "Failed to delete blog", error);
    }
  }

  // Inline (article body) image upload: returns the URL for the editor to
  // insert. Stored in its own Cloudinary folder so it can be told apart from
  // legacy images.
  async function uploadContentImage(req, res) {
    try {
      if (!req.file) return res.status(400).json({ message: "Choose an image to upload" });
      const image = await uploadImageBuffer(req.file.buffer, BLOG_CONTENT_IMAGE_FOLDER);
      return res.status(201).json({ image });
    } catch (error) {
      return serverError(res, "Image upload failed", error);
    }
  }

  async function getBlogCategories(_req, res) {
    try {
      const categories = await BlogCategoryModel.find({}).sort({ sortOrder: 1, title: 1 });
      return res.status(200).json({ categories: categories.map(formatCategory).filter(Boolean) });
    } catch (error) {
      return serverError(res, "Failed to fetch blog categories", error);
    }
  }

  async function createBlogCategory(req, res) {
    try {
      const title = req.body.title;
      const slug = slugFromTitle(title);
      if (!slug) return res.status(400).json({ message: "Category title needs letters or numbers" });

      const existing = await BlogCategoryModel.findOne({ slug });
      if (existing) {
        return res.status(409).json({ message: "A blog category with this name already exists" });
      }
      const category = await BlogCategoryModel.create({ title, slug });
      return res.status(201).json({
        message: "Category created",
        category: formatCategory(category),
      });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(409).json({ message: "A blog category with this name already exists" });
      }
      return serverError(res, "Failed to create blog category", error);
    }
  }

  return {
    getBlogs,
    getBlogById,
    createBlog,
    updateBlog,
    toggleBlogStatus,
    deleteBlog,
    uploadContentImage,
    getBlogCategories,
    createBlogCategory,
  };
}

export const {
  getBlogs,
  getBlogById,
  createBlog,
  updateBlog,
  toggleBlogStatus,
  deleteBlog,
  uploadContentImage,
  getBlogCategories,
  createBlogCategory,
} = createBlogHandlers();
