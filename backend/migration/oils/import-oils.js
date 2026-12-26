// Imports the client-supplied Essential Oil / Carrier Oil content (Google
// Sheet → linked Google Docs → migration/oils/content.json) and images (the
// two RAR archives, extracted) into MongoDB as ordinary Product records under
// the EXISTING categories, so they are fully manageable in the admin panel.
//
// Usage (run from backend/):
//   Dry run (default — reads only; writes and uploads NOTHING):
//     npm run import:oils:dry -- --images-dir "C:\oil-images"
//   Apply (all of these are required):
//     npm run import:oils -- --images-dir "C:\oil-images" --confirm-db <database name>
//
//   --images-dir <dir>  folder holding "Organic Essential Oils/",
//                       "Organic Carrier Oils/" and "Liquid Herbal Extract/"
//                       (the extracted archives).
//                       REQUIRED for --commit.
//   --commit            actually write. Also requires --confirm-db and MONGO_URI
//                       (and Cloudinary credentials). Refuses to run if the
//                       report contains any PROBLEMS.
//   --confirm-db <name> must equal the database MONGO_URI connects to; the
//                       dry run prints that name. Prevents writing to the wrong
//                       database (e.g. production) by accident.
//   --fill-empty        for products that ALREADY exist and were not created by
//                       this importer: fill only their EMPTY fields (description,
//                       SEO, origin, botanical name, detailed sections, images).
//                       Never replaces a non-empty value.
//   --move-existing    move the EXISTING products that the Sheet's oils match
//                       (by slug/name or --map-existing) into the Sheet's
//                       category (organic-essential-oil / organic-carrier-oil)
//                       when they sit in a different one. Changes ONLY the
//                       product's category: slug, content and images are
//                       untouched, and the old category address redirects to
//                       the new one. The dry run lists every WOULD MOVE.
//   --replace-legacy-images
//                       for the EXISTING products the Sheet's oils match: when
//                       ALL of a product's images still point to the old
//                       (blocked) shop address, replace them with the client's
//                       3 photos from the RAR archives. Products that have any
//                       working (e.g. Cloudinary) image are left alone. The old
//                       image list is kept in the backup.
//   --set-images a=b,c  for the EXISTING products with slug "a" (and "c"): replace
//                       their images with the client's 3 photos of the Sheet oil
//                       "b" (a plain "c" means the Sheet oil with the same slug).
//                       Works for products that already have images (unlike
//                       --replace-legacy-images). Only the product's image list
//                       changes. Old Cloudinary files are NOT deleted (they are
//                       listed in the report and kept in the backup), so
//                       nothing can break. e.g.
//                       --set-images ginger-essential-oil=ginger-oil,garlic-oil
//   --only-set-images   with --set-images: do ONLY that — create, update, fill,
//                       move and legacy-image replacement are all skipped.
//   --force-similar a,b create these slugs even though a look-alike product
//                       exists (after a human reviewed the POSSIBLE DUPLICATE).
//   --map-existing a=b  treat the Sheet oil with slug "a" as the EXISTING
//                       product with slug "b" (e.g. almond-oil=organic-sweet-
//                       almond-oil) instead of creating a duplicate. The
//                       existing product is then handled like any conflict
//                       (never overwritten; --fill-empty fills empty fields).
//
// Safety rules
//   * Never deletes anything. Never touches Category records.
//   * Existing products (matched by slug, previous slug or name) are never
//     overwritten; every conflict is listed. Look-alike names are reported as
//     POSSIBLE DUPLICATES and are not created.
//   * Idempotent: products created here carry contentImport.docId + hash; a
//     re-run reports UNCHANGED. A product edited in the admin panel after
//     import is detected (hash mismatch) and protected from re-imports.
//   * Text is copied verbatim from the client docs (content.json); nothing is
//     generated. Rows with no content document (the Ayurvedic / Liquid Herbal
//     tabs, Cade Oil's deleted doc) and image folders with no Sheet row
//     (Agarwood Oil) are reported as PENDING and never imported.
//   * Images: "<Oil Name>-1" = primary (images[0]), -2 / -3 additional. A
//     product is only created when ALL its images exist. Cloudinary assets are
//     reused when they already exist (public_id naturesnational/oils/<slug>-n).
//   * Before the first write a full JSON backup of the products and
//     categories collections is saved to migration/backups/.
//   * A machine-readable report is written to migration/logs/.

import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import {
  IMPORT_TABS,
  CLOUDINARY_FOLDER,
  TABS,
  buildPayload,
  findFolder,
  hashOf,
  imageKeyOf,
  indexImages,
  isLegacyImageUrl,
  key,
  slugify,
  titleCase,
} from "./lib.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export class ImportRefusal extends Error {}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Uploads one image unless a Cloudinary asset with that public_id exists.
async function uploadOrReuse(cloudinary, filePath, slug, n) {
  const publicId = `${CLOUDINARY_FOLDER}/${slug}-${n}`;
  try {
    const found = await cloudinary.api.resource(publicId);
    return { public_id: found.public_id, url: found.secure_url, reused: true };
  } catch (err) {
    const code = err?.http_code ?? err?.error?.http_code;
    if (code !== 404) throw err;
  }
  const res = await cloudinary.uploader.upload(filePath, {
    folder: CLOUDINARY_FOLDER,
    public_id: `${slug}-${n}`,
    use_filename: false,
    unique_filename: false,
    overwrite: false,
  });
  return { public_id: res.public_id, url: res.secure_url, reused: false };
}

// ---------------------------------------------------------------------------
// runImport — all logic, with the database / Cloudinary layer injected so it
// can be unit tested without MongoDB.
//   deps: { Product, Category, cloudinary, dbName }   (Product null = offline)
// Returns the report object.
// ---------------------------------------------------------------------------
export async function runImport(options, deps = {}) {
  const {
    records,
    imagesDir = null,
    commit = false,
    fillEmpty = false,
    moveExisting = false,
    replaceLegacyImages = false,
    setImages = {},
    onlySetImages = false,
    forceSimilar = [],
    mapExisting = {},
    confirmDb = null,
    backupDir = path.join(__dirname, "..", "backups"),
    log = () => {},
  } = options;
  const { Product = null, Category = null, cloudinary = null, dbName = null } = deps;
  const dbReady = Boolean(Product && Category);

  const report = {
    mode: commit ? "COMMIT" : "DRY RUN",
    database: dbReady ? dbName : null,
    imagesDir,
    create: [],
    update: [],
    unchanged: [],
    conflicts: [],
    wouldFill: [],
    wouldMove: [],
    moved: [],
    wouldReplaceImages: [],
    replacedImages: [],
    wouldSetImages: [],
    setImagesDone: [],
    orphanedImages: [],
    filled: [],
    pending: [],
    nameOnly: [],
    problems: [],
    created: [],
    updated: [],
    failures: [],
    backup: null,
    summary: {},
  };

  // ---- hard safety checks for --commit (fail before touching anything) ----
  if (commit) {
    if (!dbReady) throw new ImportRefusal("--commit needs a database connection (MONGO_URI is not set).");
    if (!imagesDir || !fs.existsSync(imagesDir)) {
      throw new ImportRefusal(
        "--commit needs --images-dir pointing at the extracted images (the folder containing 'Organic Essential Oils', 'Organic Carrier Oils' and 'Liquid Herbal Extract').",
      );
    }
    if (!confirmDb) {
      throw new ImportRefusal(
        `This would WRITE to database "${dbName}". If that is the database you intend, re-run with:  --confirm-db ${dbName}`,
      );
    }
    if (confirmDb !== dbName) {
      throw new ImportRefusal(
        `--confirm-db "${confirmDb}" does not match the connected database "${dbName}". Nothing was written.`,
      );
    }
    if (!cloudinary) throw new ImportRefusal("--commit needs Cloudinary credentials (backend/.env).");
  }

  const imageIndex = {};
  for (const tab of Object.keys(TABS)) imageIndex[tab] = indexImages(fs, path, imagesDir, tab);
  if (imagesDir && fs.existsSync(imagesDir)) {
    const importable = new Set(records.filter((r) => !r.missing).map((r) => r.tab));
    for (const tab of IMPORT_TABS.filter((t) => importable.has(t))) {
      if (imageIndex[tab].size === 0) {
        const top = fs.readdirSync(imagesDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
        report.problems.push(
          `no "${TABS[tab].imageFolder}" image folder found under ${imagesDir} (searched 4 levels deep). Folders directly inside it: ${top.join(", ") || "(none)"}`,
        );
      }
    }
  } else if (imagesDir) {
    report.problems.push(`--images-dir does not exist: ${imagesDir}`);
  }
  if (commit) {
    const found = Object.values(imageIndex).reduce((n, m) => n + m.size, 0);
    if (found === 0) throw new ImportRefusal(`No image folders found under ${imagesDir}.`);
  }

  const categories = {};
  if (dbReady) {
    for (const t of IMPORT_TABS) {
      const slug = TABS[t].categorySlug;
      categories[slug] = await Category.findOne({ slug }).select("_id name slug");
    }
  }
  // id -> { name, slug } for readable "from category" messages
  const catById = {};
  if (dbReady) {
    for (const c of await Category.find({}).select("name slug").lean()) catById[String(c._id)] = c;
  }

  // ---- classify records ----
  const work = [];
  for (const rec of records) {
    const name = titleCase(rec.sheetName);
    const slug = slugify(name);
    const tab = TABS[rec.tab];
    if (!tab) {
      report.problems.push(`${name}: unknown Sheet tab "${rec.tab}"`);
      continue;
    }
    if (rec.missing) {
      if (!rec.docId) {
        let inDatabase = null;
        if (dbReady) {
          const hit = await Product.findOne({
            $or: [{ slug }, { previousSlugs: slug }, { name: new RegExp(`^${escapeRe(name)}$`, "i") }],
          }).select("name slug");
          inDatabase = hit ? `${hit.name} (/${hit.slug}.html)` : false;
        }
        report.nameOnly.push({ name, tab: rec.tab, categorySlug: tab.categorySlug, inDatabase });
      } else {
        report.pending.push(`${name}: ${rec.missing} (doc ${rec.docId})`);
      }
      continue;
    }
    const folder = findFolder(imageIndex[rec.tab], name);
    const missingImages = [];
    if (imagesDir) {
      if (!folder) missingImages.push("(no image folder)");
      else for (const n of ["1", "2", "3"]) if (!folder.files[n]) missingImages.push(`-${n}`);
    }
    if (missingImages.length) report.problems.push(`${name}: missing images ${missingImages.join(", ")}`);
    const payload = buildPayload(rec);
    if (payload.metaTitle && payload.metaTitle.length > 70) report.problems.push(`${name}: metaTitle > 70 chars`);
    if (payload.metaDescription && payload.metaDescription.length > 320)
      report.problems.push(`${name}: metaDescription > 320 chars`);
    work.push({ rec, name, slug, categorySlug: tab.categorySlug, folder, payload, missingImages });
  }

  // Image folders with no Sheet row (Agarwood Oil) stay pending.
  for (const tabName of IMPORT_TABS) {
    for (const [, v] of imageIndex[tabName]) {
      const hasRecord = records.some(
        (r) =>
          r.tab === tabName &&
          findFolder(new Map([[imageKeyOf(tabName, v.folder), v]]), titleCase(r.sheetName)),
      );
      if (!hasRecord)
        report.pending.push(
          `${v.folder}: ${Object.keys(v.files).length} image(s) supplied but no Sheet row / content document`,
        );
    }
  }

  const allProducts = dbReady ? await Product.find({}).select("name slug").lean() : [];

  for (const w of work) {
    const { rec, name, slug, folder, payload } = w;
    const hash = hashOf(payload);
    let existing = null;
    if (dbReady) {
      const target = mapExisting[slug];
      existing = target
        ? await Product.findOne({ slug: target })
        : await Product.findOne({
            $or: [{ slug }, { previousSlugs: slug }, { name: new RegExp(`^${escapeRe(name)}$`, "i") }],
          });
      if (target && !existing) {
        report.problems.push(`${name}: --map-existing target "${target}" does not exist in the database`);
        continue;
      }
      if (!categories[w.categorySlug])
        report.problems.push(
          `${name}: category "${w.categorySlug}" not found in database (create it first, or fix the slug)`,
        );
    }

    if (!existing && dbReady && !forceSimilar.includes(slug)) {
      // Near-duplicate guard: e.g. an existing "Organic Sweet Almond Oil" when
      // importing "Almond Oil". Never auto-create next to a look-alike.
      const k = key(name);
      const similar = allProducts.find((p) => {
        const pk = key(p.name);
        return pk !== k && (pk.includes(k) || k.includes(pk)) && Math.min(pk.length, k.length) >= 6;
      });
      if (similar) {
        report.conflicts.push(
          `${name}: POSSIBLE DUPLICATE of existing "${similar.name}" (/${similar.slug}.html) — not created; if it is a different product use --force-similar ${slug}`,
        );
        continue;
      }
    }

    if (!existing) {
      report.create.push(
        `${name} (/${slug}.html) → ${w.categorySlug}, ${folder ? Object.keys(folder.files).length : "?"} images, ${payload.sections.length} sections`,
      );
      if (commit && w.missingImages.length === 0 && categories[w.categorySlug]) w.action = "create";
      continue;
    }

    if (existing.contentImport?.docId === rec.docId) {
      const storedHash = hashOf(existing.toObject());
      if (storedHash !== existing.contentImport.hash) {
        report.conflicts.push(`${name}: edited in the admin panel since it was imported — protected, not touched`);
      } else if (existing.contentImport.hash === hash) {
        report.unchanged.push(name);
      } else {
        report.update.push(`${name}: source document changed since last import (no admin edits)`);
        w.action = "update";
        w.existing = existing;
      }
      continue;
    }

    // Pre-existing product not created by this importer → conflict, never overwritten.
    const empty = [];
    for (const f of ["description", "metaTitle", "metaDescription", "origin", "botanicalName"]) {
      if (!existing[f] && payload[f]) empty.push(f);
    }
    if (!existing.sections?.length && payload.sections.length) empty.push(`sections(${payload.sections.length})`);
    if (!existing.images?.length && w.missingImages.length === 0 && folder) empty.push("images(3)");
    const differs = [];
    if (existing.description && existing.description !== payload.description) differs.push("description");
    if (existing.metaTitle && existing.metaTitle !== payload.metaTitle) differs.push("metaTitle");
    if (existing.metaDescription && existing.metaDescription !== payload.metaDescription) differs.push("metaDescription");
    if (existing.images?.length) differs.push(`images(${existing.images.length})`);
    report.conflicts.push(
      `${name}: already exists as "${existing.name}" (/${existing.slug}.html) — NOT overwritten; existing values kept: ${differs.join(", ") || "none"}; empty fields that --fill-empty could add: ${empty.join(", ") || "none"}`,
    );
    if (
      replaceLegacyImages &&
      existing.images?.length &&
      existing.images.every((img) => isLegacyImageUrl(img.url)) &&
      w.missingImages.length === 0 &&
      folder
    ) {
      w.replaceImages = true;
      w.existing = existing;
      report.wouldReplaceImages.push(
        `${name} → existing "${existing.name}" (/${existing.slug}.html): ${existing.images.length} old-shop image(s) (blocked) → the client's 3 photos`,
      );
    }
    const targetCategory = categories[w.categorySlug];
    if (moveExisting && targetCategory && String(existing.category) !== String(targetCategory._id)) {
      const from = catById[String(existing.category)];
      w.move = true;
      w.existing = existing;
      report.wouldMove.push(
        `${name} → existing "${existing.name}" (/${existing.slug}.html): ${from ? `${from.name} (${from.slug})` : "no category"} → ${targetCategory.name} (${targetCategory.slug})`,
      );
    }
    if (fillEmpty) {
      if (empty.length) w.action = "fill"; // nothing empty -> nothing to write
      w.existing = existing;
      w.fillPlan = empty;
      report.wouldFill.push(`${name} → existing "${existing.name}": ${empty.join(", ") || "nothing empty, no change"}`);
    }
  }

  if (onlySetImages) {
    for (const w of work) w.action = w.move = w.replaceImages = undefined;
    report.create = [];
  }

  // ---- --set-images: swap the photos of named EXISTING products ----
  const setImagePlans = [];
  for (const [targetSlug, oilSlug] of Object.entries(setImages)) {
    const w = work.find((x) => x.slug === oilSlug);
    if (!w) {
      report.problems.push(`--set-images ${targetSlug}=${oilSlug}: no importable Sheet oil with slug "${oilSlug}"`);
      continue;
    }
    if (!imagesDir) {
      report.problems.push(`--set-images ${targetSlug}: needs --images-dir`);
      continue;
    }
    if (!dbReady) continue; // offline: nothing to look up
    const existing = await Product.findOne({ $or: [{ slug: targetSlug }, { previousSlugs: targetSlug }] });
    if (!existing) {
      report.problems.push(`--set-images ${targetSlug}: no product with this slug in the database`);
      continue;
    }
    if (w.missingImages.length) continue; // already reported as a PROBLEM
    const current = (existing.images || []).map((i) => i.public_id).filter(Boolean);
    const wanted = ["1", "2", "3"].map((n) => `${CLOUDINARY_FOLDER}/${oilSlug}-${n}`);
    if (current.length === 3 && current.every((id, i) => id === wanted[i])) {
      report.unchanged.push(`${existing.name}: already uses the client's photos`);
      continue;
    }
    const note = `"${existing.name}" (/${existing.slug}.html): ${existing.images?.length || 0} current image(s) → the client's 3 photos from "${w.folder.folder}"`;
    report.wouldSetImages.push(note);
    setImagePlans.push({ w, existing, note });
  }

  report.summary = {
    sheetRows: records.length,
    importable: work.length,
    wouldCreate: report.create.length,
    conflicts: report.conflicts.length,
    unchanged: report.unchanged.length,
    wouldMove: report.wouldMove.length,
    wouldReplaceImages: report.wouldReplaceImages.length,
    wouldSetImages: report.wouldSetImages.length,
    pendingNoContent: report.pending.length,
    nameOnlyRows: report.nameOnly.length,
    problems: report.problems.length,
  };

  if (!commit) return report;

  // ---------------------------- APPLY (commit) ----------------------------
  if (report.problems.length) {
    throw new ImportRefusal(`Refusing to write: fix the PROBLEMS first:\n  - ${report.problems.join("\n  - ")}`);
  }

  // Nothing to write (idempotent re-run): no backup needed.
  if (!setImagePlans.length && !work.some((x) => x.action || x.move || x.replaceImages)) {
    report.summary.created = report.summary.updated = report.summary.filled = report.summary.moved = report.summary.replacedImages = report.summary.setImages = report.summary.failed = 0;
    return report;
  }

  // Full backup of both collections before the first write.
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const file = path.join(backupDir, `oils-import-${stamp}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        takenAt: new Date().toISOString(),
        database: dbName,
        products: await Product.find({}).lean(),
        categories: await Category.find({}).lean(),
      },
      null,
      1,
    ),
  );
  report.backup = file;
  log(`Backup written: ${file}`);

  const uploadAll = async (w) => {
    const out = [];
    for (const n of ["1", "2", "3"]) {
      const r = await uploadOrReuse(cloudinary, w.folder.files[n], w.slug, n);
      out.push({ public_id: r.public_id, url: r.url });
    }
    return out;
  };

  for (const w of work.filter((x) => x.action || x.move || x.replaceImages)) {
    try {
      const contentImport = {
        source: "google-doc",
        docId: w.rec.docId,
        hash: hashOf(w.payload),
        importedAt: new Date(),
      };
      if (w.action === "create") {
        const images = await uploadAll(w);
        await Product.create({
          name: w.name,
          slug: w.slug,
          category: categories[w.categorySlug]._id,
          ...w.payload,
          images,
          isActive: true,
          contentImport,
        });
        report.created.push(w.name);
        log(`created ${w.name}`);
      } else if (w.action === "update") {
        Object.assign(w.existing, w.payload, { contentImport });
        await w.existing.save();
        report.updated.push(w.name);
        log(`updated ${w.name}`);
      } else if (w.action === "fill" || w.move || w.replaceImages) {
        const p = w.existing;
        const filled = [];
        if (w.action === "fill") {
          for (const f of ["description", "metaTitle", "metaDescription", "origin", "botanicalName"]) {
            if (!p[f] && w.payload[f]) {
              p[f] = w.payload[f];
              filled.push(f);
            }
          }
          if (!p.sections?.length && w.payload.sections.length) {
            p.sections = w.payload.sections;
            filled.push("sections");
          }
          if (!p.images?.length && w.missingImages.length === 0) {
            p.images = await uploadAll(w);
            filled.push("images");
          }
        }
        let replacedNote = null;
        if (w.replaceImages && !filled.includes("images")) {
          const before = p.images.length;
          p.images = await uploadAll(w);
          replacedNote = `${w.name} → "${p.name}": ${before} old-shop image(s) → 3 client photos`;
        }
        let movedNote = null;
        if (w.move) {
          const from = catById[String(p.category)];
          p.category = categories[w.categorySlug]._id;
          movedNote = `${w.name} → "${p.name}": ${from ? from.slug : "no category"} → ${w.categorySlug}`;
        }
        if (filled.length || w.move || replacedNote) await p.save();
        if (w.action === "fill") {
          report.filled.push(`${w.name} → "${p.name}": ${filled.join(", ") || "nothing empty"}`);
          log(`filled ${p.name}: ${filled.join(", ") || "nothing"}`);
        }
        if (movedNote) {
          report.moved.push(movedNote);
          log(`moved ${movedNote}`);
        }
        if (replacedNote) {
          report.replacedImages.push(replacedNote);
          log(`replaced images: ${replacedNote}`);
        }
      }
    } catch (err) {
      report.failures.push(`${w.name}: ${err.message}`);
      log(`FAILED ${w.name}: ${err.message} (left unchanged; re-run to retry)`);
    }
  }

  for (const plan of setImagePlans) {
    try {
      const p = plan.existing;
      const before = (p.images || []).map((i) => i.public_id || i.url);
      p.images = await uploadAll(plan.w);
      await p.save();
      report.setImagesDone.push(plan.note);
      // Old files stay on Cloudinary (never deleted here); listed so the owner can clean them up later.
      report.orphanedImages.push(`${p.name}: ${before.join(", ") || "(none)"}`);
      log(`set images: ${plan.note}`);
    } catch (err) {
      report.failures.push(`${plan.existing.name}: ${err.message}`);
      log(`FAILED images for ${plan.existing.name}: ${err.message} (left unchanged; re-run to retry)`);
    }
  }

  // Verify what was created really is in the database.
  for (const name of report.created) {
    const slug = slugify(name);
    if (!(await Product.findOne({ slug }).select("_id"))) report.failures.push(`${name}: not found after creation`);
  }
  report.summary.created = report.created.length;
  report.summary.updated = report.updated.length;
  report.summary.filled = report.filled.length;
  report.summary.moved = report.moved.length;
  report.summary.replacedImages = report.replacedImages.length;
  report.summary.setImages = report.setImagesDone.length;
  report.summary.failed = report.failures.length;
  return report;
}

// ----------------------------- command line -----------------------------
function printReport(report) {
  const print = (title, list) => {
    console.log(`\n${title} (${list.length})`);
    list.forEach((l) => console.log("  - " + l));
  };
  console.log(`\n=== Oils import report — ${report.mode} ===`);
  console.log(
    `database: ${report.database ?? "OFFLINE (no MONGO_URI: duplicate/conflict detection skipped)"} | images dir: ${report.imagesDir ?? "(none)"}`,
  );
  print("WOULD CREATE" + (report.mode === "COMMIT" ? " (see CREATED below for the result)" : ""), report.create);
  print("WOULD UPDATE (previous import, source changed, no admin edits)", report.update);
  print("UNCHANGED (previous import, identical)", report.unchanged);
  print("CONFLICTS — existing products are NOT overwritten", report.conflicts);
  print("WOULD FILL EMPTY FIELDS (--fill-empty)", report.wouldFill);
  print("WOULD MOVE EXISTING PRODUCTS TO THE SHEET'S CATEGORY (--move-existing)", report.wouldMove);
  print("WOULD REPLACE BROKEN OLD-SHOP IMAGES WITH THE CLIENT'S PHOTOS (--replace-legacy-images)", report.wouldReplaceImages);
  print("WOULD SET THE CLIENT'S PHOTOS ON EXISTING PRODUCTS (--set-images)", report.wouldSetImages);
  print("PENDING — no readable client content / not imported", report.pending);
  const inDb = report.nameOnly.filter((n) => n.inDatabase);
  const notInDb = report.nameOnly.filter((n) => n.inDatabase === false);
  console.log(
    `\nNAME-ONLY SHEET ROWS (${report.nameOnly.length}) — no content document or images supplied, so nothing is imported`,
  );
  if (report.database) {
    console.log(`  already in the database: ${inDb.length}; not in the database: ${notInDb.length}`);
    notInDb.forEach((n) => console.log(`  - NOT IN DB: ${n.name}  [${n.tab} → ${n.categorySlug}]`));
  } else {
    console.log("  (connect to the database to see which already exist)");
  }
  print("PROBLEMS", report.problems);
  if (report.mode === "COMMIT") {
    print("CREATED", report.created);
    print("UPDATED", report.updated);
    print("FILLED", report.filled);
    print("MOVED (category only)", report.moved);
    print("IMAGES REPLACED", report.replacedImages);
    print("PHOTOS SET (--set-images)", report.setImagesDone);
    print("OLD IMAGES NO LONGER USED (left on Cloudinary, not deleted)", report.orphanedImages);
    print("FAILED", report.failures);
    console.log(`\nBackup: ${report.backup}`);
  } else {
    console.log("\nDry run complete. Nothing was written or uploaded.");
  }
}

async function cli() {
  const dotenv = (await import("dotenv")).default;
  dotenv.config({ path: path.join(__dirname, "..", ".env") });
  dotenv.config({ path: path.join(__dirname, "..", "..", ".env") });

  const argv = process.argv;
  const argAt = (f) => (argv.indexOf(f) !== -1 ? argv[argv.indexOf(f) + 1] : undefined);
  const options = {
    records: JSON.parse(fs.readFileSync(path.join(__dirname, "content.json"), "utf8")),
    imagesDir: argAt("--images-dir") ? path.resolve(argAt("--images-dir")) : null,
    commit: argv.includes("--commit"),
    fillEmpty: argv.includes("--fill-empty"),
    moveExisting: argv.includes("--move-existing"),
    replaceLegacyImages: argv.includes("--replace-legacy-images"),
    setImages: Object.fromEntries(
      String(argAt("--set-images") || "")
        .split(",")
        .filter(Boolean)
        .map((pair) => {
          const [target, oil] = pair.split("=").map((x) => x.trim());
          return [target, oil || target];
        }),
    ),
    onlySetImages: argv.includes("--only-set-images"),
    forceSimilar: String(argAt("--force-similar") || "").split(",").filter(Boolean),
    mapExisting: Object.fromEntries(
      String(argAt("--map-existing") || "")
        .split(",")
        .filter(Boolean)
        .map((p) => p.split("=").map((s) => s.trim())),
    ),
    confirmDb: argAt("--confirm-db") || null,
    log: console.log,
  };
  if (argv.includes("--help")) {
    console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(0, 64).join("\n"));
    return;
  }
  if (!options.imagesDir) console.warn("! --images-dir not given: image mapping cannot be checked.");

  const deps = {};
  let mongoose = null;
  if (process.env.MONGO_URI) {
    const { connectMongo } = await import("../db/mongo.js");
    const conn = await connectMongo();
    mongoose = (await import("mongoose")).default;
    deps.Product = (await import("../../src/models/Product.js")).default;
    deps.Category = (await import("../../src/models/Category.js")).default;
    deps.dbName = conn.name;
    console.log(`Connected to database: ${conn.name}`);
  } else {
    console.warn("! MONGO_URI not set: running OFFLINE — conflict detection against the database is SKIPPED.");
  }
  if (options.commit) deps.cloudinary = (await import("../../config/cloudinary.js")).default;

  let exitCode = 0;
  try {
    const report = await runImport(options, deps);
    printReport(report);
    const logs = path.join(__dirname, "..", "logs");
    fs.mkdirSync(logs, { recursive: true });
    const out = path.join(logs, `oils-import-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    fs.writeFileSync(out, JSON.stringify(report, null, 2));
    console.log(`Report saved: ${out}`);
    if (report.failures.length) exitCode = 1;
  } catch (err) {
    if (err instanceof ImportRefusal) {
      console.error(`\nREFUSED: ${err.message}`);
      exitCode = 2;
    } else {
      console.error(err);
      exitCode = 1;
    }
  } finally {
    if (mongoose) await mongoose.connection.close();
  }
  process.exit(exitCode);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  cli();
}
