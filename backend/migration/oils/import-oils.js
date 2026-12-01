// Imports the client-supplied Essential Oil / Carrier Oil content (Google
// Sheet → linked Google Docs → migration/oils/content.json) and images
// (the two RAR archives, extracted) into MongoDB as Product records.
//
// Usage (run from backend/):
//   Dry run (default — writes NOTHING, uploads NOTHING):
//     node migration/oils/import-oils.js --images-dir /path/to/extracted
//   Apply:
//     node migration/oils/import-oils.js --images-dir /path/to/extracted --commit
//
//   --images-dir  folder containing "Organic Essential Oils/" and
//                 "Organic Carrier Oils/" (the extracted RAR archives).
//   --commit      actually write (needs MONGO_URI + Cloudinary credentials).
//   --force-similar slug1,slug2   create these even though a look-alike
//                 product exists (reviewed by a human). Without it, look-alikes
//                 (e.g. "Sweet Almond Oil" vs "Almond Oil") are reported as
//                 POSSIBLE DUPLICATES and skipped.
//   --fill-empty  for products that ALREADY exist and were not created by
//                 this importer: fill only their EMPTY fields (description,
//                 sections, SEO, origin, botanical name, images). Never
//                 replaces a non-empty value. Without this flag such
//                 products are only reported as CONFLICTS and left alone.
//
// Safety rules
//   * Never deletes anything. Never touches Category records.
//   * Idempotent: products created here carry contentImport.docId; a re-run
//     with unchanged content reports UNCHANGED and writes nothing.
//   * Existing products (matched by slug, previous slug or name) are never
//     overwritten — see --fill-empty above. Every conflict is listed.
//   * Text is copied verbatim from the client docs (content.json); nothing
//     is generated. Records without readable content (Cade Oil) and image
//     folders without a Sheet row (Agarwood Oil) stay PENDING, uncreated.
//   * Image mapping: "<Oil Name>-1" = primary image (images[0]), -2 / -3
//     additional. A product is only created when ALL its images exist.
//   * A JSON backup of every existing document it modifies is written to
//     migration/backups/ before the first write.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

import {
  buildPayload,
  hashOf,
  key,
  slugify,
  titleCase,
} from "./lib.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, "..", ".env") });
dotenv.config({ path: path.join(__dirname, "..", "..", ".env") });

const COMMIT = process.argv.includes("--commit");
const FILL_EMPTY = process.argv.includes("--fill-empty");
// Slugs (comma separated) for which a look-alike existing product has been
// reviewed and a new product should be created anyway.
const forceSimilarArg = process.argv.indexOf("--force-similar");
const FORCE_SIMILAR_SLUGS =
  forceSimilarArg !== -1 ? String(process.argv[forceSimilarArg + 1] || "").split(",") : [];
let FORCE_SIMILAR = false;
const argAt = (flag) => {
  const i = process.argv.indexOf(flag);
  return i !== -1 ? process.argv[i + 1] : undefined;
};
const imagesDir = argAt("--images-dir")
  ? path.resolve(argAt("--images-dir"))
  : null;

const CATEGORY_SLUG = {
  "Organic Essential Oils": "organic-essential-oil",
  "Organic Carrier Oils": "organic-carrier-oil",
};
const IMAGE_FOLDER = {
  "Organic Essential Oils": "Organic Essential Oils",
  "Organic Carrier Oils": "Organic Carrier Oils",
};
const CLOUDINARY_FOLDER = "naturesnational/oils";
const IMG_RE = /^(.*?)\s*-\s*(\d)\.(jpe?g|png|webp)$/i;

// Folder index: normalized folder name -> { folder, files: {1: path, 2:..} }
function indexImages(tab) {
  const index = new Map();
  if (!imagesDir) return index;
  const base = path.join(imagesDir, IMAGE_FOLDER[tab]);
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
function findFolder(index, name) {
  const k = key(name);
  if (index.has(k)) return index.get(k);
  for (const [fk, v] of index) {
    if (k.startsWith(fk) && k.length - fk.length <= 1) return v;
  }
  return null;
}

async function main() {
  const records = JSON.parse(
    fs.readFileSync(path.join(__dirname, "content.json"), "utf8"),
  );
  const report = {
    create: [],
    update: [],
    unchanged: [],
    conflicts: [],
    filled: [],
    pending: [],
    problems: [],
  };

  if (!imagesDir) {
    console.warn("! --images-dir not given: image mapping cannot be checked.");
  }
  const imageIndex = {
    "Organic Essential Oils": indexImages("Organic Essential Oils"),
    "Organic Carrier Oils": indexImages("Organic Carrier Oils"),
  };

  // Optional DB connection (needed for conflict detection and --commit).
  let Product = null;
  let Category = null;
  let dbReady = false;
  if (process.env.MONGO_URI) {
    const { connectMongo } = await import("../db/mongo.js");
    await connectMongo();
    Product = (await import("../../src/models/Product.js")).default;
    Category = (await import("../../src/models/Category.js")).default;
    dbReady = true;
  } else {
    console.warn(
      "! MONGO_URI not set: running OFFLINE — duplicate/conflict detection against the database is SKIPPED.",
    );
    if (COMMIT) {
      console.error("Refusing --commit without MONGO_URI.");
      process.exit(1);
    }
  }

  const categories = {};
  if (dbReady) {
    for (const slug of Object.values(CATEGORY_SLUG)) {
      categories[slug] = await Category.findOne({ slug }).select("_id name");
    }
  }

  const work = [];
  for (const rec of records) {
    const name = titleCase(rec.sheetName);
    const slug = slugify(name);
    const categorySlug = CATEGORY_SLUG[rec.tab];
    if (rec.missing) {
      report.pending.push(`${name}: ${rec.missing} (doc ${rec.docId})`);
      continue;
    }
    const folder = findFolder(imageIndex[rec.tab], name);
    const missingImages = [];
    if (imagesDir) {
      if (!folder) missingImages.push("(no image folder)");
      else for (const n of ["1", "2", "3"]) if (!folder.files[n]) missingImages.push(`-${n}`);
    }
    if (missingImages.length) {
      report.problems.push(`${name}: missing images ${missingImages.join(", ")}`);
    }
    const payload = buildPayload(rec);
    if (payload.metaTitle && payload.metaTitle.length > 70)
      report.problems.push(`${name}: metaTitle > 70 chars`);
    if (payload.metaDescription && payload.metaDescription.length > 255)
      report.problems.push(`${name}: metaDescription > 255 chars`);
    work.push({ rec, name, slug, categorySlug, folder, payload, missingImages });
  }

  // Image folders with no Sheet row (Agarwood Oil) stay pending.
  for (const tab of Object.keys(imageIndex)) {
    const used = new Set(
      work.map((w) => w.folder?.folder).filter(Boolean),
    );
    for (const [, v] of imageIndex[tab]) {
      if (used.has(v.folder)) continue;
      const hasRecord = records.some(
        (r) => r.tab === tab && findFolder(new Map([[key(v.folder), v]]), titleCase(r.sheetName)),
      );
      if (!hasRecord)
        report.pending.push(
          `${v.folder}: ${Object.keys(v.files).length} image(s) supplied but no Sheet row / content document`,
        );
    }
  }

  let allProducts = [];
  if (dbReady) {
    allProducts = await Product.find({}).select("name slug").lean();
  }
  for (const w of work) {
    FORCE_SIMILAR = FORCE_SIMILAR_SLUGS.includes(w.slug);
    const { rec, name, slug, folder, payload } = w;
    const hash = hashOf(payload);
    let existing = null;
    if (dbReady) {
      existing = await Product.findOne({
        $or: [
          { slug },
          { previousSlugs: slug },
          { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
        ],
      });
      if (!categories[w.categorySlug])
        report.problems.push(
          `${name}: category "${w.categorySlug}" not found in database (create it first, or fix the slug)`,
        );
    }

    if (!existing && dbReady && !FORCE_SIMILAR) {
      // Near-duplicate guard: e.g. an existing "Sweet Almond Oil" when
      // importing "Almond Oil". Never auto-create next to a look-alike.
      const k = key(name);
      const similar = allProducts.find((p) => {
        const pk = key(p.name);
        return pk !== k && (pk.includes(k) || k.includes(pk)) && Math.min(pk.length, k.length) >= 6;
      });
      if (similar) {
        report.conflicts.push(
          `${name}: POSSIBLE DUPLICATE of existing "${similar.name}" (/${similar.slug}.html) — not created; use --force-similar ${slug} to create anyway`,
        );
        continue;
      }
    }

    if (!existing) {
      report.create.push(`${name} (/${slug}.html) → ${w.categorySlug}, ${folder ? Object.keys(folder.files).length : "?"} images, ${payload.sections.length} sections`);
      if (COMMIT && w.missingImages.length === 0 && categories[w.categorySlug])
        w.action = "create";
      continue;
    }

    const importedHere = existing.contentImport?.docId === rec.docId;
    if (importedHere) {
      const storedHash = hashOf(existing.toObject());
      if (storedHash !== existing.contentImport.hash) {
        // The imported fields no longer match what was imported → someone
        // edited this product in the admin panel. Never overwrite that.
        report.conflicts.push(
          `${name}: edited in the admin panel since it was imported — protected, not touched`,
        );
      } else if (existing.contentImport.hash === hash) {
        report.unchanged.push(name);
      } else {
        report.update.push(`${name}: source document changed since last import (no admin edits)`);
        w.action = "update";
        w.existing = existing;
      }
      continue;
    }

    // Pre-existing product not created by this importer → conflict.
    const diffs = [];
    if (existing.description && existing.description !== payload.description) diffs.push("description");
    if (existing.metaTitle && existing.metaTitle !== payload.metaTitle) diffs.push("metaTitle");
    if (existing.metaDescription && existing.metaDescription !== payload.metaDescription) diffs.push("metaDescription");
    if (existing.sections?.length) diffs.push("sections");
    if (existing.images?.length) diffs.push(`images(${existing.images.length})`);
    report.conflicts.push(
      `${name}: already exists as "${existing.name}" (/${existing.slug}.html); existing non-empty fields that differ: ${diffs.join(", ") || "none"}`,
    );
    if (FILL_EMPTY) {
      w.action = "fill";
      w.existing = existing;
    }
  }

  // ----- Report -----
  const print = (title, list) => {
    console.log(`\n${title} (${list.length})`);
    list.forEach((l) => console.log("  - " + l));
  };
  console.log(`\n=== Oils import report — ${COMMIT ? "COMMIT" : "DRY RUN"} ===`);
  console.log(`Sheet records: ${records.length}; images dir: ${imagesDir || "(none)"}; database: ${dbReady ? "connected" : "OFFLINE"}`);
  print("WOULD CREATE", report.create);
  print("WOULD UPDATE (previous import, source changed)", report.update);
  print("UNCHANGED (previous import, identical)", report.unchanged);
  print("CONFLICTS — existing products left untouched" + (FILL_EMPTY ? " (empty fields will be filled)" : ""), report.conflicts);
  print("PENDING — awaiting client content / not imported", report.pending);
  print("PROBLEMS", report.problems);

  if (!COMMIT) {
    console.log("\nDry run complete. Nothing was written or uploaded.");
    if (dbReady) (await import("mongoose")).default.connection.close();
    return;
  }

  // ----- Apply -----
  const todo = work.filter((w) => w.action);
  const backupTargets = todo.filter((w) => w.existing).map((w) => w.existing.toObject());
  if (backupTargets.length) {
    const dir = path.join(__dirname, "..", "backups");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `oils-import-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    fs.writeFileSync(file, JSON.stringify(backupTargets, null, 2));
    console.log(`Backup of ${backupTargets.length} existing product(s): ${file}`);
  }
  const cloudinary = (await import("../../config/cloudinary.js")).default;

  async function uploadImages(w) {
    const out = [];
    for (const n of ["1", "2", "3"]) {
      const res = await cloudinary.uploader.upload(w.folder.files[n], {
        folder: CLOUDINARY_FOLDER,
        public_id: `${w.slug}-${n}`,
        use_filename: false,
        unique_filename: false,
        overwrite: false,
      });
      out.push({ public_id: res.public_id, url: res.secure_url });
    }
    return out;
  }

  for (const w of todo) {
    try {
      const hash = hashOf(w.payload);
      const contentImport = { source: "google-doc", docId: w.rec.docId, hash, importedAt: new Date() };
      if (w.action === "create") {
        const images = await uploadImages(w);
        await Product.create({
          name: w.name,
          slug: w.slug,
          category: categories[w.categorySlug]._id,
          ...w.payload,
          images,
          isActive: true,
          contentImport,
        });
        console.log(`created ${w.name}`);
      } else if (w.action === "update") {
        const p = w.existing;
        Object.assign(p, w.payload, { contentImport });
        await p.save();
        console.log(`updated ${w.name}`);
      } else if (w.action === "fill") {
        const p = w.existing;
        const filled = [];
        for (const f of ["description", "metaTitle", "metaDescription", "origin", "botanicalName"]) {
          if (!p[f] && w.payload[f]) { p[f] = w.payload[f]; filled.push(f); }
        }
        if (!p.sections?.length) { p.sections = w.payload.sections; filled.push("sections"); }
        if (!p.images?.length && w.missingImages.length === 0) { p.images = await uploadImages(w); filled.push("images"); }
        if (filled.length) await p.save();
        report.filled.push(`${w.name}: ${filled.join(", ") || "nothing empty"}`);
      }
    } catch (err) {
      console.error(`FAILED ${w.name}: ${err.message} (left unchanged; re-run to retry)`);
    }
  }
  print("FILLED (existing products, empty fields only)", report.filled);
  (await import("mongoose")).default.connection.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
