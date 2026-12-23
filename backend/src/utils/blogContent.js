import sanitizeHtml from "sanitize-html";

// ---------------------------------------------------------------------------
// HTML sanitising
//
// Blog bodies are stored as HTML and rendered on the public site with
// dangerouslySetInnerHTML, so everything an admin saves goes through this
// allow-list first. The list is deliberately broad: it covers every tag,
// attribute and inline-style property found in the 92 migrated posts
// (tables, colgroups, spans with inline styles, images, align/dir/lang
// attributes, data-* attributes ...) so legitimate formatting is preserved.
// What is removed: <script>, <style>, <iframe>/<object>/<embed>, <form>
// elements, event-handler attributes (onclick ...), javascript:/vbscript:
// URLs, and style declarations that can load resources or script.
// ---------------------------------------------------------------------------

const ALLOWED_TAGS = [
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "br", "hr", "div", "span", "center",
  "strong", "b", "em", "i", "u", "s", "strike", "del", "ins", "mark",
  "small", "sub", "sup", "abbr", "cite", "q", "code", "pre", "kbd",
  "ul", "ol", "li", "dl", "dt", "dd",
  "a", "img", "figure", "figcaption", "blockquote", "address",
  "table", "caption", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "th", "td",
];

const GLOBAL_ATTRIBUTES = ["class", "id", "title", "dir", "lang", "align", "style", "data-*"];

const ALLOWED_ATTRIBUTES = {
  "*": GLOBAL_ATTRIBUTES,
  a: ["href", "name", "target", "rel", "hreflang"],
  img: ["src", "alt", "width", "height", "loading", "referrerpolicy", "srcset", "sizes"],
  table: ["border", "cellpadding", "cellspacing", "width", "height", "rules", "frame", "summary", "bgcolor"],
  td: ["colspan", "rowspan", "width", "height", "valign", "bgcolor", "nowrap", "scope"],
  th: ["colspan", "rowspan", "width", "height", "valign", "bgcolor", "nowrap", "scope"],
  tr: ["valign", "bgcolor"],
  col: ["span", "width"],
  colgroup: ["span", "width"],
  ol: ["start", "type", "reversed"],
  ul: ["type"],
  li: ["value", "type"],
  q: ["cite"],
  blockquote: ["cite"],
};

// Inline styles: a property is kept only if it is on this list AND its value
// cannot pull in a resource or run script.
const SAFE_STYLE_PROPERTIES = [
  "all", "color", "background", "background-color", "font", "font-family", "font-size",
  "font-style", "font-weight", "font-variant", "line-height", "letter-spacing", "word-spacing",
  "text-align", "text-decoration", "text-indent", "text-transform", "white-space", "vertical-align",
  "width", "height", "max-width", "min-width", "max-height", "min-height",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "border", "border-top", "border-right", "border-bottom", "border-left",
  "border-color", "border-style", "border-width", "border-collapse", "border-spacing", "border-radius",
  "display", "float", "clear", "list-style", "list-style-type", "table-layout", "overflow-wrap", "word-break",
];
// A value is accepted unless it contains url(), expression, javascript:,
// vbscript:, @import, behavior/binding or a CSS escape backslash.
const SAFE_STYLE_VALUE = /^(?!.*(?:url\s*\(|expression|javascript|vbscript|@import|behavior|binding|\\)).*$/i;
const styleRules = Object.fromEntries(SAFE_STYLE_PROPERTIES.map((p) => [p, [SAFE_STYLE_VALUE]]));

export const SANITIZE_OPTIONS = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTRIBUTES,
  allowedStyles: { "*": styleRules },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesByTag: { img: ["http", "https", "data"] },
  allowedSchemesAppliedToAttributes: ["href", "src", "cite"],
  allowProtocolRelative: true,
  // Elements whose text content is dropped together with the element.
  nonTextTags: ["script", "style", "textarea", "option", "noscript", "iframe", "object", "embed"],
  disallowedTagsMode: "discard",
};

export function sanitizeBlogContent(html) {
  if (typeof html !== "string" || !html) return "";
  return sanitizeHtml(html, SANITIZE_OPTIONS);
}

// Compare two HTML strings ignoring line-ending differences (a browser
// textarea normalises CRLF to LF), so opening and re-saving an unchanged post
// never counts as an edit.
export function sameContent(a, b) {
  const norm = (s) => String(s ?? "").replace(/\r\n?/g, "\n");
  return norm(a) === norm(b);
}

// ---------------------------------------------------------------------------
// Slugs
//
// Existing slugs keep their original casing and are never normalised. New
// slugs are generated lowercase from the title but an admin may type a
// different one. Uniqueness is checked case-insensitively against every
// current slug and every previous slug, so "Importers" and "importers" can
// never both exist.
// ---------------------------------------------------------------------------

export const BLOG_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
export const BLOG_SLUG_MAX = 200;

export function slugFromTitle(title) {
  return String(title ?? "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, BLOG_SLUG_MAX)
    .replace(/-+$/g, "");
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export async function findSlugOwner(Blog, slug, excludeId = null) {
  const exact = new RegExp(`^${escapeRegExp(slug)}$`, "i");
  const filter = { $or: [{ slug: exact }, { previousSlugs: exact }] };
  if (excludeId) filter._id = { $ne: excludeId };
  return Blog.findOne(filter).select("title slug previousSlugs");
}

export async function createUniqueBlogSlug(Blog, base, excludeId = null) {
  if (!base) throw new Error("Unable to generate a slug from the title");
  let candidate = base;
  let counter = 2;
  // eslint-disable-next-line no-await-in-loop
  while (await findSlugOwner(Blog, candidate, excludeId)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  return candidate;
}

// ---------------------------------------------------------------------------
// Cloudinary image bookkeeping
// ---------------------------------------------------------------------------

// Folder used for images uploaded from the blog editor into the article body.
export const BLOG_CONTENT_IMAGE_FOLDER = "naturesnational/blog/content";
export const BLOG_FEATURED_IMAGE_FOLDER = "naturesnational/blog";

// https://res.cloudinary.com/<cloud>/image/upload/[transforms/]v123/<public_id>.<ext>
export function cloudinaryPublicIdFromUrl(url) {
  if (typeof url !== "string") return null;
  const match = url.match(/^https?:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:[^/]+\/)*?(?:v\d+\/)?(.+?)(?:\.[A-Za-z0-9]+)?(?:\?.*)?$/);
  return match ? decodeURIComponent(match[1]) : null;
}

export function imageUrlsInHtml(html) {
  const urls = new Set();
  for (const m of String(html ?? "").matchAll(/<img\b[^>]*?\ssrc\s*=\s*(["'])(.*?)\1/gi)) {
    urls.add(m[2]);
  }
  return [...urls];
}

// Inline images that were uploaded through this admin (and therefore live in
// the blog-content folder). Legacy images (old shop URLs, other folders) are
// never returned, so they can never be deleted from Cloudinary.
export function ownedContentImages(html) {
  return imageUrlsInHtml(html)
    .map((url) => ({ url, publicId: cloudinaryPublicIdFromUrl(url) }))
    .filter((i) => i.publicId && i.publicId.startsWith(`${BLOG_CONTENT_IMAGE_FOLDER}/`));
}

// True when anything other than `excludeBlogId` still uses this image:
// another blog's featured image or article body, a product image, or a
// category image. Matches on the Cloudinary public_id and on the URL.
export async function isImageReferencedElsewhere({ Blog, Product, Category }, { publicId, url }, excludeBlogId = null) {
  const needles = [publicId, url].filter(Boolean);
  if (!needles.length) return true; // nothing to identify it by: treat as in use

  const notSelf = excludeBlogId ? { _id: { $ne: excludeBlogId } } : {};

  for (const needle of needles) {
    const re = new RegExp(escapeRegExp(needle));
    const hit = await Blog.findOne({
      ...notSelf,
      $or: [{ "image.public_id": needle }, { "image.url": needle }, { content: re }],
    }).select("_id");
    if (hit) return true;
  }
  for (const Model of [Product, Category].filter(Boolean)) {
    for (const needle of needles) {
      const hit = await Model.findOne({
        $or: [
          { "images.public_id": needle },
          { "images.url": needle },
          { "image.public_id": needle },
          { "image.url": needle },
        ],
      }).select("_id");
      if (hit) return true;
    }
  }
  return false;
}
