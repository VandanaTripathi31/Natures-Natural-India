import {
  TEXT_FIELD_LIMITS,
  sanitizeImageOrder,
  sanitizeSections,
  sanitizeSpecifications,
} from "../utils/productContent.js";

function parseBoolean(value, fallback = true) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }

  if (typeof value === "boolean") {
    return value;
  }

  return ["true", "1", "active", "yes"].includes(String(value).toLowerCase());
}

export function parseRemovedImageIds(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  if (typeof value !== "string" || !value.trim()) {
    return [];
  }

  const trimmed = value.trim();

  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item).trim()).filter(Boolean);
      }
    } catch {
      return [];
    }
  }

  return [trimmed];
}

function parseStringArray(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  if (typeof value !== "string" || !value.trim()) {
    return [];
  }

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

function validateName(name) {
  if (!name || !String(name).trim()) {
    return "Product name is required";
  }

  if (String(name).trim().length < 2) {
    return "Product name must be at least 2 characters";
  }

  if (String(name).trim().length > 160) {
    return "Product name cannot exceed 160 characters";
  }

  return null;
}

function validateSeoFields(body) {
  const { metaTitle, metaDescription, metaKeywords, description } = body;

  if (description && String(description).length > 5000) {
    return "Description cannot exceed 5000 characters";
  }

  if (metaTitle && String(metaTitle).length > 70) {
    return "Meta title cannot exceed 70 characters";
  }

  if (metaDescription && String(metaDescription).length > 255) {
    return "Meta description cannot exceed 255 characters";
  }

  if (metaKeywords && String(metaKeywords).length > 255) {
    return "Meta keywords cannot exceed 255 characters";
  }

  return null;
}

// Extended fields shared by create and update. A field that was not sent is
// left alone (undefined); sent values are trimmed/normalised in place.
function normalizeContentFields(body) {
  // Multipart form submission turns textarea line breaks into CRLF; store
  // plain LF so text round-trips identically.
  if (typeof body.description === "string") {
    body.description = body.description.replace(/\r\n?/g, "\n");
  }

  for (const [field, limit] of Object.entries(TEXT_FIELD_LIMITS)) {
    if (body[field] === undefined) continue;
    body[field] = String(body[field]).replace(/\r\n?/g, "\n").trim();
    if (body[field].length > limit) {
      return `${field} cannot exceed ${limit} characters`;
    }
  }

  for (const [field, sanitize] of [
    ["sections", sanitizeSections],
    ["specifications", sanitizeSpecifications],
    ["imageOrder", sanitizeImageOrder],
  ]) {
    if (body[field] === undefined) continue;
    const result = sanitize(body[field]);
    if (result.error) return result.error;
    body[field] = result.value;
  }

  return null;
}

function validateCategoryId(category) {
  if (!category || !String(category).trim()) {
    return "Category is required";
  }

  return null;
}

export function validateCreateProduct(req, res, next) {
  const nameError = validateName(req.body.name);

  if (nameError) {
    return res.status(400).json({ message: nameError });
  }

  const categoryError = validateCategoryId(req.body.category);

  if (categoryError) {
    return res.status(400).json({ message: categoryError });
  }

  const seoError = validateSeoFields(req.body);

  if (seoError) {
    return res.status(400).json({ message: seoError });
  }

  const contentError = normalizeContentFields(req.body);

  if (contentError) {
    return res.status(400).json({ message: contentError });
  }

  req.body.isActive = parseBoolean(req.body.isActive, true);
  req.body.featured = parseBoolean(req.body.featured, false);
  req.body.benefits = parseStringArray(req.body.benefits);
  req.body.uses = parseStringArray(req.body.uses);
  req.body.removedImageIds = parseRemovedImageIds(req.body.removedImageIds);

  return next();
}

export function validateUpdateProduct(req, res, next) {
  if (req.body.name !== undefined) {
    const nameError = validateName(req.body.name);

    if (nameError) {
      return res.status(400).json({ message: nameError });
    }
  }

  if (req.body.category !== undefined) {
    const categoryError = validateCategoryId(req.body.category);

    if (categoryError) {
      return res.status(400).json({ message: categoryError });
    }
  }

  const seoError = validateSeoFields(req.body);

  if (seoError) {
    return res.status(400).json({ message: seoError });
  }

  const contentError = normalizeContentFields(req.body);

  if (contentError) {
    return res.status(400).json({ message: contentError });
  }

  if (req.body.isActive !== undefined) {
    req.body.isActive = parseBoolean(req.body.isActive, true);
  }

  if (req.body.featured !== undefined) {
    req.body.featured = parseBoolean(req.body.featured, false);
  }

  if (req.body.benefits !== undefined) {
    req.body.benefits = parseStringArray(req.body.benefits);
  }

  if (req.body.uses !== undefined) {
    req.body.uses = parseStringArray(req.body.uses);
  }

  if (req.body.removedImageIds !== undefined) {
    req.body.removedImageIds = parseRemovedImageIds(req.body.removedImageIds);
  }

  return next();
}

export function validateStatusUpdate(req, res, next) {
  if (req.body.isActive === undefined) {
    return res.status(400).json({ message: "isActive is required" });
  }

  req.body.isActive = parseBoolean(req.body.isActive, true);
  return next();
}

export function validateFeaturedUpdate(req, res, next) {
  if (req.body.featured === undefined) {
    return res.status(400).json({ message: "featured is required" });
  }

  req.body.featured = parseBoolean(req.body.featured, false);
  return next();
}
