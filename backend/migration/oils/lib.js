// Pure helpers shared by import-oils.js and its tests.
import crypto from "crypto";

export const key = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
export const slugify = (s) =>
  String(s)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
export const titleCase = (s) =>
  String(s)
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());


export function buildPayload(rec) {
  const rows = rec.sections
    .flatMap((s) => s.blocks)
    .filter((b) => b.type === "rows")
    .flatMap((b) => b.rows);
  const row = (label) =>
    rows.find((r) => r.label.toLowerCase() === label)?.value || undefined;
  return {
    description: rec.intro.map((p) => p.text).join("\n\n"),
    metaTitle: rec.metaTitle || undefined,
    metaDescription: rec.metaDescription || undefined,
    origin: row("country of origin"),
    botanicalName: row("botanical name"),
    sections: rec.sections.map((s) => ({
      heading: s.heading,
      blocks: s.blocks,
    })),
  };
}

// Canonical form of the imported fields. Used both when importing and when
// re-reading a stored product, so "has this product been edited since the
// import?" is a plain hash comparison (key order / undefined-safe).
export function canonical(p) {
  const block = (b) => {
    const o = { type: b.type };
    if (b.text !== undefined && b.text !== null) o.text = b.text;
    if (b.items) o.items = [...b.items];
    if (b.rows) o.rows = b.rows.map((r) => ({ label: r.label, value: r.value }));
    return o;
  };
  return {
    description: p.description || "",
    metaTitle: p.metaTitle || "",
    metaDescription: p.metaDescription || "",
    origin: p.origin || "",
    botanicalName: p.botanicalName || "",
    sections: (p.sections || []).map((s) => ({
      heading: s.heading || "",
      blocks: (s.blocks || []).map(block),
    })),
  };
}
export const hashOf = (payload) =>
  crypto
    .createHash("sha1")
    .update(JSON.stringify(canonical(payload)))
    .digest("hex");

// Sheet tab -> existing category slug + the extracted-RAR folder holding its
// images (null = no images supplied for that tab).
export const TABS = {
  "Organic Essential Oils": {
    categorySlug: "organic-essential-oil",
    imageFolder: "Organic Essential Oils",
  },
  "Organic Carrier Oils": {
    categorySlug: "organic-carrier-oil",
    imageFolder: "Organic Carrier Oils",
  },
  // Name-only tabs (no content documents, no images yet): reported, never
  // imported. Slugs are the existing categories on the live site.
  "Ayurvedic Herbal Oils": {
    categorySlug: "ayurvedic-herbal-oil",
    imageFolder: null,
  },
  "Liquid Herbal Extracts": {
    categorySlug: "liquid-herbals-extracts",
    imageFolder: null,
  },
};

export const CLOUDINARY_FOLDER = "naturesnational/oils";
const IMG_RE = /^(.*?)\s*-\s*(\d)\.(jpe?g|png|webp)$/i;

// Scans <imagesDir>/<tab image folder>/<oil>/<Oil Name>-N.jpeg
// -> Map(normalizedFolderName -> { folder, files: { "1": path, ... } })
export function indexImages(fs, path, imagesDir, tab) {
  const index = new Map();
  const sub = TABS[tab]?.imageFolder;
  if (!imagesDir || !sub) return index;
  const base = path.join(imagesDir, sub);
  if (!fs.existsSync(base)) return index;
  for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const files = {};
    for (const f of fs.readdirSync(path.join(base, dir.name))) {
      const m = f.match(IMG_RE);
      if (m) files[m[2]] = path.join(base, dir.name, f);
    }
    index.set(key(dir.name), { folder: dir.name, files });
  }
  return index;
}

// Match a record's name to an image folder. Tolerates the archive's typo'd
// folder "Rosehip Seed Oi" (one trailing character short).
export function findFolder(index, name) {
  const k = key(name);
  if (index.has(k)) return index.get(k);
  for (const [fk, v] of index) {
    if (k.startsWith(fk) && k.length - fk.length <= 1) return v;
  }
  return null;
}
