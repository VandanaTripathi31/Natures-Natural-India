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
  // Slugs are the existing categories on the live site. A tab with no content
  // documents is reported as name-only, never imported.
  "Ayurvedic Herbal Oils": {
    categorySlug: "ayurvedic-herbal-oil",
    imageFolder: "Ayurvedic Herbal oil (A-Z) NNI",
    // product folders are named "<Name> Ayurvedic Herbal Oil" (files "<same>-1.jpeg")
    imageFolderSuffix: "Ayurvedic Herbal Oil",
  },
  "Liquid Herbal Extracts": {
    categorySlug: "liquid-herbals-extracts",
    // the client's archive folder is named "Liquid Herbal Extract" (singular)
    imageFolder: "Liquid Herbal Extract",
  },
};

// Tabs whose products are imported (content documents + images supplied).
export const IMPORT_TABS = ["Organic Essential Oils", "Organic Carrier Oils", "Liquid Herbal Extracts", "Ayurvedic Herbal Oils"];

// Sheet name (normalised, without trailing "oil") -> spelling used on the image folder.
// The client spelt these two differently in the Sheet and in the image archive.
const FOLDER_NAME_ALIASES = { dhanavantara: "dhanvantara", mahamasha: "mahanasha" };

export const CLOUDINARY_FOLDER = "naturesnational/oils";
const IMG_RE = /^(.*?)\s*-\s*(\d)\.(jpe?g|png|webp)$/i;

// Finds the folder called `name` (e.g. "Organic Essential Oils") anywhere up to
// `maxDepth` levels below `root`, breadth first. Extracting a RAR often adds a
// wrapper folder named after the archive, and the two archives may sit in
// different parents, so an exact <root>/<name> path cannot be assumed. If the
// match itself contains a same-named folder (a doubled wrapper) it descends.
// A directory entry that is a folder, or a symlink / junction to one.
function isDir(fs, path, parent, entry) {
  if (entry.isDirectory()) return true;
  if (!entry.isSymbolicLink()) return false;
  try {
    return fs.statSync(path.join(parent, entry.name)).isDirectory();
  } catch {
    return false;
  }
}

export function locateFolder(fs, path, root, name, maxDepth = 4) {
  const want = key(name);
  const queue = [[root, 0]];
  while (queue.length) {
    const [dir, depth] = queue.shift();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (!isDir(fs, path, dir, e)) continue;
      const full = path.join(dir, e.name);
      if (key(e.name) === want) {
        let found = full;
        for (;;) {
          const inner = fs.readdirSync(found, { withFileTypes: true }).find((x) => isDir(fs, path, found, x) && key(x.name) === want);
          if (!inner) return found;
          found = path.join(found, inner.name);
        }
      }
      if (depth < maxDepth) queue.push([full, depth + 1]);
    }
  }
  return null;
}

// Scans <imagesDir>/**/<tab image folder>/<oil>/<Oil Name>-N.jpeg
// -> Map(normalizedFolderName -> { folder, files: { "1": path, ... } })
export function indexImages(fs, path, imagesDir, tab) {
  const index = new Map();
  const sub = TABS[tab]?.imageFolder;
  if (!imagesDir || !sub) return index;
  const base = locateFolder(fs, path, imagesDir, sub);
  if (!base) return index;
  for (const dir of fs.readdirSync(base, { withFileTypes: true })) {
    if (!isDir(fs, path, base, dir)) continue;
    const files = {};
    for (const f of fs.readdirSync(path.join(base, dir.name))) {
      const m = f.match(IMG_RE);
      if (m) files[m[2]] = path.join(base, dir.name, f);
    }
    index.set(imageKeyOf(tab, dir.name), { folder: dir.name, files });
  }
  return index;
}

// The key an image folder is indexed under (folder name without the tab's suffix).
export function imageKeyOf(tab, folderName) {
  const suffix = TABS[tab]?.imageFolderSuffix;
  const k = key(folderName);
  return suffix && k.endsWith(key(suffix)) ? k.slice(0, -key(suffix).length) : k;
}

// Match a record's name to an image folder. Tolerates the archive's typo'd
// folder "Rosehip Seed Oi" (one trailing character short).
export function findFolder(index, name) {
  const k = key(name);
  if (index.has(k)) return index.get(k);
  const bare = k.replace(/oil$/, "");
  for (const c of [bare, FOLDER_NAME_ALIASES[bare]]) if (c && index.has(c)) return index.get(c);
  for (const [fk, v] of index) {
    if (k.startsWith(fk) && k.length - fk.length <= 1) return v;
  }
  return null;
}

// True for an image URL on the OLD Magento shop host (or a bare relative path
// left over from that migration). That host now answers 403 to every request,
// so the website falls back to its placeholder photo for such images. Mirrors
// isLegacyMediaUrl() in frontend/src/lib/image-url.js.
export function isLegacyImageUrl(value) {
  const url = typeof value === "string" ? value.trim() : "";
  if (!url) return false;
  if (!/^(https?:)?\/\//i.test(url)) return true; // relative path: resolved against the legacy host
  try {
    const host = new URL(url.startsWith("//") ? `https:${url}` : url).hostname;
    return host === "naturesnaturalindia.com" || host.endsWith(".naturesnaturalindia.com");
  } catch {
    return false;
  }
}
