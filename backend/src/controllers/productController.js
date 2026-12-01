import mongoose from "mongoose";
import Product from "../models/Product.js";
import Category from "../models/Category.js";
import { createUniqueSlug } from "../utils/slugify.js";
import {
  deleteImages,
  uploadMultipleImageBuffers,
} from "../../utils/cloudinaryUpload.js";
import { applyImageOrder, imageKey } from "../utils/productContent.js";

function formatCategoryRef(category) {
  if (!category) return null;

  return {
    id: category._id?.toString?.() ?? category.id,
    name: category.name,
    slug: category.slug,
    image: category.image ?? null,
  };
}

function normalizeImages(images = []) {
  return images
    .map((image) => ({
      public_id: image?.public_id ?? "",
      url: image?.url ?? image?.secure_url ?? "",
    }))
    // `public_id` is only present for images uploaded/re-hosted through
    // Cloudinary. Products brought in by the default (IMAGE_MODE=reference)
    // migration store a valid `url` pointing at the legacy media host with
    // an intentionally empty `public_id` (see migration/lib/images.js). The
    // old `image.public_id && image.url` check dropped every one of those
    // — i.e. every migrated product's image — leaving `images: []` in the
    // API response and forcing the frontend to fall back to the
    // no-image/no_selection placeholder. A usable image only requires a
    // non-empty `url`; `public_id` is optional metadata used for
    // Cloudinary asset management (deletion, etc.), not for display.
    .filter((image) => image.url);
}

// Slug for a product whose name changed. Unlike category-less createUniqueSlug
// this also avoids any slug another product still answers to via
// previousSlugs (the public API resolves those too).
async function createProductSlug(name, excludeId = null) {
  let slug = await createUniqueSlug(Product, name, excludeId);
  const base = slug;
  let counter = 1;
  while (
    await Product.exists({
      ...(excludeId ? { _id: { $ne: excludeId } } : {}),
      previousSlugs: slug,
    })
  ) {
    slug = `${base}-${counter}`;
    counter += 1;
    slug = await createUniqueSlug(Product, slug, excludeId);
  }
  return slug;
}

// `includeContent` adds the heavy editable page content (sections, overview,
// specifications …). List responses omit it; the admin edit form loads the
// full product by id (GET /:id) so it can never save a half-loaded form.
function formatProduct(product, options) {
  const includeContent = options?.includeContent === true;
  const category =
    product.category && typeof product.category === "object"
      ? formatCategoryRef(product.category)
      : product.category
        ? { id: product.category.toString() }
        : null;

  return {
    id: product._id.toString(),
    name: product.name,
    slug: product.slug,
    description: product.description ?? "",
    botanicalName: product.botanicalName ?? "",
    origin: product.origin ?? "",
    extractionMethod: product.extractionMethod ?? "",
    benefits: product.benefits ?? [],
    uses: product.uses ?? [],
    ...(includeContent
      ? {
        productCode: product.productCode ?? "",
        overview: product.overview ?? "",
        blendsWith: product.blendsWith ?? "",
        history: product.history ?? "",
        storage: product.storage ?? "",
        precautions: product.precautions ?? "",
        faqs: product.faqs ?? "",
        specifications: (product.specifications ?? []).map((row) => ({
          label: row.label ?? "",
          value: row.value ?? "",
        })),
        sections: (product.sections ?? []).map((section) => ({
          heading: section.heading ?? "",
          blocks: (section.blocks ?? []).map((block) => ({
            type: block.type,
            ...(block.text !== undefined ? { text: block.text } : {}),
            ...(block.items ? { items: [...block.items] } : {}),
            ...(block.rows
              ? { rows: block.rows.map((r) => ({ label: r.label, value: r.value })) }
              : {}),
          })),
        })),
      }
      : {}),
    featured: product.featured,
    category,
    images: normalizeImages(product.images),
    metaTitle: product.metaTitle ?? "",
    metaDescription: product.metaDescription ?? "",
    metaKeywords: product.metaKeywords ?? "",
    isActive: product.isActive,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
}

function buildSearchFilter(search, status, categoryId) {
  const filter = {};

  if (search) {
    const regex = new RegExp(search.trim(), "i");
    filter.$or = [
      { name: regex },
      { slug: regex },
      { botanicalName: regex },
      { origin: regex },
      { metaTitle: regex },
      { metaDescription: regex },
      { metaKeywords: regex },
    ];
  }

  if (status === "active") {
    filter.isActive = true;
  } else if (status === "inactive") {
    filter.isActive = false;
  }

  if (categoryId && mongoose.Types.ObjectId.isValid(categoryId)) {
    filter.category = categoryId;
  }

  return filter;
}

async function ensureCategoryExists(categoryId) {
  const category = await Category.findById(categoryId);

  if (!category) {
    const error = new Error("Category not found");
    error.statusCode = 404;
    throw error;
  }

  return category;
}

async function uploadProductImagesFromRequest(req) {
  if (!req.files?.length) {
    return [];
  }

  const buffers = req.files
    .map((file) => file.buffer)
    .filter((buffer) => Buffer.isBuffer(buffer) && buffer.length > 0);

  if (!buffers.length) {
    throw new Error("Uploaded image files are empty or invalid");
  }

  return uploadMultipleImageBuffers(buffers, "natures-national/products");
}

function applyRemovedImages(product, removedImageIds = []) {
  if (!removedImageIds.length) {
    return [];
  }

  // An image is identified by its Cloudinary public_id, or by its URL for
  // legacy (reference-mode) images that have no public_id.
  const removedSet = new Set(removedImageIds);
  const isRemoved = (image) => removedSet.has(imageKey(image));
  const imagesToDelete = product.images
    .filter((image) => isRemoved(image) && image.public_id)
    .map((image) => image.public_id);

  product.images = product.images.filter((image) => !isRemoved(image));

  return imagesToDelete;
}

export async function getProducts(req, res) {
  try {
    const page = Math.max(Number.parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit, 10) || 10, 1),
      50,
    );
    const search = req.query.search?.trim() ?? "";
    const status = req.query.status ?? "all";
    const categoryId = req.query.category ?? "";
    const skip = (page - 1) * limit;

    const filter = buildSearchFilter(search, status, categoryId);

    const [products, total] = await Promise.all([
      Product.find(filter)
        .populate("category", "name slug image isActive")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      Product.countDocuments(filter),
    ]);

    return res.status(200).json({
      products: products.map(formatProduct),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch products",
      error: error.message,
    });
  }
}

export async function getProductById(req, res) {
  try {
    const product = await Product.findById(req.params.id).populate(
      "category",
      "name slug image isActive",
    );

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    return res.status(200).json({
      product: formatProduct(product, { includeContent: true }),
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch product",
      error: error.message,
    });
  }
}

export async function getRelatedProducts(req, res) {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const limit = Math.min(Number.parseInt(req.query.limit, 10) || 8, 20);

    const relatedProducts = await Product.find({
      _id: { $ne: product._id },
      category: product.category,
      isActive: true,
    })
      .populate("category", "name slug")
      .sort({ featured: -1, createdAt: -1 })
      .limit(limit);

    return res.status(200).json({
      products: relatedProducts.map(formatProduct),
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to fetch related products",
      error: error.message,
    });
  }
}

export async function createProduct(req, res) {
  let uploadedImages = [];

  try {
    await ensureCategoryExists(req.body.category);

    const {
      name,
      description = "",
      botanicalName = "",
      origin = "",
      extractionMethod = "",
      benefits = [],
      uses = [],
      featured = false,
      category,
      metaTitle = "",
      metaDescription = "",
      metaKeywords = "",
      isActive = true,
      productCode = "",
      overview = "",
      blendsWith = "",
      history = "",
      storage = "",
      precautions = "",
      faqs = "",
      specifications = [],
      sections = [],
      imageOrder,
    } = req.body;

    const slug = await createProductSlug(name);
    uploadedImages = applyImageOrder(
      [],
      await uploadProductImagesFromRequest(req),
      imageOrder,
    );

    const product = await Product.create({
      name: name.trim(),
      slug,
      description: description?.trim(),
      botanicalName: botanicalName?.trim(),
      origin: origin?.trim(),
      extractionMethod: extractionMethod?.trim(),
      benefits,
      uses,
      featured,
      category,
      images: uploadedImages,
      metaTitle: metaTitle?.trim(),
      metaDescription: metaDescription?.trim(),
      metaKeywords: metaKeywords?.trim(),
      isActive,
      productCode,
      overview,
      blendsWith,
      history,
      storage,
      precautions,
      faqs,
      specifications,
      sections,
    });

    const populated = await Product.findById(product._id).populate(
      "category",
      "name slug image isActive",
    );

    return res.status(201).json({
      message: "Product created successfully",
      product: formatProduct(populated, { includeContent: true }),
    });
  } catch (error) {
    if (uploadedImages.length) {
      await deleteImages(uploadedImages.map((image) => image.public_id));
    }

    if (error.statusCode === 404) {
      return res.status(404).json({ message: error.message });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        message: "A product with this name or slug already exists",
      });
    }

    return res.status(500).json({
      message: "Failed to create product",
      error: error.message,
    });
  }
}

export async function updateProduct(req, res) {
  let uploadedImages = [];

  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    const {
      name,
      description,
      botanicalName,
      origin,
      extractionMethod,
      benefits,
      uses,
      featured,
      category,
      metaTitle,
      metaDescription,
      metaKeywords,
      isActive,
      removedImageIds = [],
      productCode,
      overview,
      blendsWith,
      history,
      storage,
      precautions,
      faqs,
      specifications,
      sections,
      imageOrder,
    } = req.body;

    if (category !== undefined) {
      await ensureCategoryExists(category);
      product.category = category;
    }

    // The slug (the public URL) only changes when the name genuinely
    // changes. An edit that re-sends the unchanged name must NOT regenerate
    // it — legacy products keep Magento-aligned slugs that differ from
    // slugify(name). When it does change, the old slug is kept in
    // previousSlugs so existing links keep resolving (and 301 to the new one).
    if (name !== undefined && name.trim() !== product.name) {
      const previousSlug = product.slug;
      product.name = name.trim();
      const nextSlug = await createProductSlug(name, product._id);
      if (nextSlug !== previousSlug) {
        product.slug = nextSlug;
        const slugHistory = new Set(product.previousSlugs ?? []);
        slugHistory.add(previousSlug);
        slugHistory.delete(nextSlug);
        product.previousSlugs = [...slugHistory];
      }
    }

    if (description !== undefined) product.description = description.trim();
    if (botanicalName !== undefined) product.botanicalName = botanicalName.trim();
    if (origin !== undefined) product.origin = origin.trim();
    if (extractionMethod !== undefined) {
      product.extractionMethod = extractionMethod.trim();
    }
    if (benefits !== undefined) product.benefits = benefits;
    if (uses !== undefined) product.uses = uses;
    if (featured !== undefined) product.featured = featured;
    if (metaTitle !== undefined) product.metaTitle = metaTitle.trim();
    if (metaDescription !== undefined) {
      product.metaDescription = metaDescription.trim();
    }
    if (metaKeywords !== undefined) product.metaKeywords = metaKeywords.trim();
    if (isActive !== undefined) product.isActive = isActive;
    if (productCode !== undefined) product.productCode = productCode;
    if (overview !== undefined) product.overview = overview;
    if (blendsWith !== undefined) product.blendsWith = blendsWith;
    if (history !== undefined) product.history = history;
    if (storage !== undefined) product.storage = storage;
    if (precautions !== undefined) product.precautions = precautions;
    if (faqs !== undefined) product.faqs = faqs;
    if (specifications !== undefined) product.specifications = specifications;
    if (sections !== undefined) product.sections = sections;

    const imagesToDelete = applyRemovedImages(product, removedImageIds);
    uploadedImages = await uploadProductImagesFromRequest(req);

    if (uploadedImages.length || imageOrder !== undefined) {
      // Keep surviving images, add the new uploads, then apply the admin's
      // chosen order (first image = primary). Without an imageOrder this is
      // the previous behaviour: existing images, then the new ones.
      product.images = applyImageOrder(
        product.images.map((image) => image),
        uploadedImages,
        imageOrder,
      );
    }

    await product.save();

    if (imagesToDelete.length) {
      await deleteImages(imagesToDelete);
    }

    const populated = await Product.findById(product._id).populate(
      "category",
      "name slug image isActive",
    );

    return res.status(200).json({
      message: "Product updated successfully",
      product: formatProduct(populated, { includeContent: true }),
    });
  } catch (error) {
    if (uploadedImages.length) {
      await deleteImages(uploadedImages.map((image) => image.public_id));
    }

    if (error.statusCode === 404) {
      return res.status(404).json({ message: error.message });
    }

    if (error.code === 11000) {
      return res.status(409).json({
        message: "A product with this name or slug already exists",
      });
    }

    return res.status(500).json({
      message: "Failed to update product",
      error: error.message,
    });
  }
}

export async function toggleProductStatus(req, res) {
  try {
    const product = await Product.findById(req.params.id).populate(
      "category",
      "name slug image isActive",
    );

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    product.isActive = req.body.isActive;
    await product.save();

    return res.status(200).json({
      message: `Product marked as ${product.isActive ? "active" : "inactive"}`,
      product: formatProduct(product),
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to update product status",
      error: error.message,
    });
  }
}

export async function toggleProductFeatured(req, res) {
  try {
    const product = await Product.findById(req.params.id).populate(
      "category",
      "name slug image isActive",
    );

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    product.featured = req.body.featured;
    await product.save();

    return res.status(200).json({
      message: `Product ${product.featured ? "marked as featured" : "removed from featured"}`,
      product: formatProduct(product),
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to update featured status",
      error: error.message,
    });
  }
}

export async function deleteProduct(req, res) {
  try {
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({ message: "Product not found" });
    }

    if (product.images?.length) {
      await deleteImages(product.images.map((image) => image.public_id));
    }

    await product.deleteOne();

    return res.status(200).json({
      message: "Product deleted successfully",
    });
  } catch (error) {
    return res.status(500).json({
      message: "Failed to delete product",
      error: error.message,
    });
  }
}
