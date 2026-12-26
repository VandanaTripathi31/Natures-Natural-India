// Tests the importer's full commit path against the in-memory database:
// safety refusals, creation, idempotency, conflicts, --fill-empty, protection
// of admin edits, Cloudinary reuse and failure handling.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import mongoose from "mongoose";
import Product from "../src/models/Product.js";
import Category from "../src/models/Category.js";
import { ImportRefusal, runImport } from "../migration/oils/import-oils.js";
import { TABS, isLegacyImageUrl, slugify, titleCase } from "../migration/oils/lib.js";
import { installFakeDb } from "./support/fakeDb.js";

const allRecords = JSON.parse(
  fs.readFileSync(new URL("../migration/oils/content.json", import.meta.url), "utf8"),
);
// The original oils scenarios run on the Essential/Carrier oils plus two
// synthetic name-only rows; Liquid Herbal Extracts and Ayurvedic Herbal Oils
// have their own tests at the end of this file.
const NAME_ONLY = ["Aloe Vera", "Ashoka Oil"].map((sheetName) => ({
  tab: "Ayurvedic Herbal Oils", sheetName, docId: null, docUrl: null, missing: "no content document linked in the Sheet (name only)",
}));
const records = [...allRecords.filter((r) => r.tab.startsWith("Organic")), ...NAME_ONLY];

// Synthetic image folders mirroring the extracted RARs (incl. the archive's
// quirks: "Rosehip Seed Oi" folder, "Frangipani Oil -1.jpeg" names, plus the
// Cade Oil / Agarwood Oil folders that have images but no importable content).
function makeImagesDir({ liquid = false, ayurvedic = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oilimgs-"));
  const add = (tab, folder, base) => {
    const dir = path.join(root, TABS[tab].imageFolder, folder);
    fs.mkdirSync(dir, { recursive: true });
    for (const n of [1, 2, 3]) fs.writeFileSync(path.join(dir, `${base}${n === 1 && base.endsWith(" ") ? "-" : "-"}${n}.jpeg`), "x");
  };
  for (const r of records.filter((x) => x.docId)) {
    const name = titleCase(r.sheetName);
    if (name === "Rosehip Seed Oil") add(r.tab, "Rosehip Seed Oi", name);
    else if (name === "Frangipani Oil") add(r.tab, name, name + " ");
    else add(r.tab, name, name);
  }
  add("Organic Essential Oils", "Agarwood Oil", "Agarwood Oil");
  // Liquid Herbal Extracts: every Sheet row incl. the two whose doc is not shared
  for (const r of liquid ? allRecords.filter((x) => x.tab === "Liquid Herbal Extracts") : []) {
    const name = titleCase(r.sheetName);
    add(r.tab, name, name);
  }
  // Ayurvedic Herbal Oils: folders "<Name> Ayurvedic Herbal Oil" (Sheet spells two names differently)
  for (const r of ayurvedic ? allRecords.filter((x) => x.tab === "Ayurvedic Herbal Oils") : []) {
    const stem = r.sheetName.replace(/ Oil$/, "").replace("Dhanavantara", "Dhanvantara").replace("Mahamasha", "Mahanasha");
    const folder = `${stem} Ayurvedic Herbal Oil`;
    const dir = path.join(root, TABS[r.tab].imageFolder, folder);
    fs.mkdirSync(dir, { recursive: true });
    for (const n of [1, 2, 3]) fs.writeFileSync(path.join(dir, `${folder}-${n}.jpeg`), "x");
  }
  return root;
}
const IMAGES = makeImagesDir();
const IMAGES_WITH_LIQUID = makeImagesDir({ liquid: true, ayurvedic: true });

function fakeCloudinary({ existing = [], failFor = [] } = {}) {
  const uploads = [];
  return {
    uploads,
    api: {
      resource: async (id) => {
        if (existing.includes(id)) return { public_id: id, secure_url: `https://cdn.test/${id}` };
        throw { http_code: 404 };
      },
    },
    uploader: {
      upload: async (file, opts) => {
        const id = `${opts.folder}/${opts.public_id}`;
        if (failFor.some((s) => id.includes(s))) throw new Error("upload exploded");
        uploads.push(id);
        return { public_id: id, secure_url: `https://cdn.test/${id}` };
      },
    },
  };
}

function setup({ withCategories = true } = {}) {
  const db = installFakeDb({ models: [Product, Category] });
  if (withCategories) {
    db.add(Category, { name: "Organic Essential Oil", slug: "organic-essential-oil", isActive: true });
    db.add(Category, { name: "Organic Carrier Oil", slug: "organic-carrier-oil", isActive: true });
    db.add(Category, { name: "Liquid Herbals Extracts", slug: "liquid-herbals-extracts", isActive: true });
    db.add(Category, { name: "Ayurvedic Herbal Oil", slug: "ayurvedic-herbal-oil", isActive: true });
  }
  return db;
}

const base = () => ({
  records,
  imagesDir: IMAGES,
  backupDir: fs.mkdtempSync(path.join(os.tmpdir(), "oilbk-")),
});
const deps = (extra = {}) => ({ Product, Category, dbName: "nni_test", cloudinary: fakeCloudinary(), ...extra });

test("dry run: 38 to create, 2 name-only rows, Cade + Agarwood pending, nothing written", async () => {
  const db = setup();
  const report = await runImport(base(), deps());
  assert.equal(report.create.length, 38);
  assert.equal(report.nameOnly.length, 2);
  assert.deepEqual(report.problems, []);
  assert.equal(report.pending.length, 2);
  assert.ok(report.pending.some((p) => p.startsWith("Cade Oil")));
  assert.ok(report.pending.some((p) => p.startsWith("Agarwood Oil")));
  assert.equal(db.all(Product).length, 0);
});

test("name-only rows report whether they already exist in the database", async () => {
  const db = setup();
  const cat = db.all(Category)[0]._id;
  db.add(Product, { name: "Aloe Vera", slug: "aloe-vera", category: cat });
  const report = await runImport(base(), deps());
  const aloe = report.nameOnly.find((n) => n.name === "Aloe Vera");
  const ashoka = report.nameOnly.find((n) => n.name === "Ashoka Oil");
  assert.ok(aloe.inDatabase);
  assert.equal(ashoka.inDatabase, false);
});

test("commit is refused without images dir, db confirmation, or on mismatch (nothing written)", async () => {
  const db = setup();
  await assert.rejects(() => runImport({ ...base(), imagesDir: null, commit: true, confirmDb: "nni_test" }, deps()), ImportRefusal);
  await assert.rejects(() => runImport({ ...base(), commit: true }, deps()), /--confirm-db nni_test/);
  await assert.rejects(() => runImport({ ...base(), commit: true, confirmDb: "production" }, deps()), /does not match/);
  await assert.rejects(() => runImport({ ...base(), commit: true, confirmDb: "nni_test" }, { Product: null, Category: null }), /database connection/);
  assert.equal(db.all(Product).length, 0);
});

test("commit is refused when the report has PROBLEMS (missing category) and writes nothing", async () => {
  const db = setup({ withCategories: false });
  await assert.rejects(() => runImport({ ...base(), commit: true, confirmDb: "nni_test" }, deps()), /not found in database/);
  assert.equal(db.all(Product).length, 0);
});

test("commit creates 38 products with 3 ordered images, then a re-run is idempotent", async () => {
  const db = setup();
  const cloud = fakeCloudinary();
  const opts = { ...base(), commit: true, confirmDb: "nni_test" };
  const r1 = await runImport(opts, deps({ cloudinary: cloud }));
  assert.equal(r1.created.length, 38);
  assert.deepEqual(r1.failures, []);
  assert.equal(cloud.uploads.length, 114);
  assert.ok(fs.existsSync(r1.backup));
  const products = db.all(Product);
  assert.equal(products.length, 38);
  const almond = products.find((p) => p.slug === "almond-oil");
  assert.deepEqual(almond.images.map((i) => i.public_id), [
    "naturesnational/oils/almond-oil-1", "naturesnational/oils/almond-oil-2", "naturesnational/oils/almond-oil-3",
  ]);
  assert.equal(almond.contentImport.source, "google-doc");
  const cats = Object.fromEntries(db.all(Category).map((c) => [String(c._id), c.slug]));
  assert.equal(products.filter((p) => cats[String(p.category)] === "organic-essential-oil").length, 23);
  assert.equal(products.filter((p) => cats[String(p.category)] === "organic-carrier-oil").length, 15);
  assert.equal(new Set(products.map((p) => p.slug)).size, 38);

  // second run: nothing new, no uploads, nothing duplicated
  const cloud2 = fakeCloudinary();
  const r2 = await runImport(opts, deps({ cloudinary: cloud2 }));
  assert.equal(r2.created.length, 0);
  assert.equal(r2.unchanged.length, 38);
  assert.equal(r2.backup, null, "a no-op re-run must not write another backup");
  assert.equal(cloud2.uploads.length, 0);
  assert.equal(db.all(Product).length, 38);
});

test("a product edited in the admin after import is protected from re-import", async () => {
  const db = setup();
  const opts = { ...base(), commit: true, confirmDb: "nni_test" };
  await runImport(opts, deps());
  const garlic = db.all(Product).find((p) => p.slug === "garlic-oil");
  garlic.description = "Rewritten by the owner in the admin panel";
  const r = await runImport(opts, deps());
  assert.ok(r.conflicts.some((c) => c.startsWith("Garlic Oil") && /edited in the admin/.test(c)));
  assert.equal(garlic.description, "Rewritten by the owner in the admin panel");
  assert.equal(r.unchanged.length, 37);
});

test("existing products are never overwritten; look-alikes are not duplicated", async () => {
  const db = setup();
  const cat = db.all(Category)[0]._id;
  const carrier = db.all(Category)[1]._id;
  const ginger = db.add(Product, {
    name: "Ginger Root Essential Oil (Fresh)", slug: "ginger-oil", category: cat,
    description: "Owner description", metaTitle: "Owner title", images: [{ public_id: "o1", url: "https://x/1" }],
  });
  db.add(Product, { name: "Organic Sweet Almond Oil", slug: "organic-sweet-almond-oil", category: carrier });
  const opts = { ...base(), commit: true, confirmDb: "nni_test" };
  const r = await runImport(opts, deps());
  assert.ok(r.conflicts.some((c) => c.startsWith("Ginger Oil") && /NOT overwritten/.test(c)));
  assert.ok(r.conflicts.some((c) => c.startsWith("Almond Oil") && /POSSIBLE DUPLICATE/.test(c)));
  assert.equal(ginger.description, "Owner description");
  assert.deepEqual(ginger.images.map((i) => i.public_id), ["o1"]);
  assert.equal(ginger.sections.length, 0);
  assert.ok(!db.all(Product).some((p) => p.slug === "almond-oil"));
  assert.equal(db.all(Product).length, 2 + 36); // 38 minus ginger & almond

  // after review, the look-alike can be created explicitly
  const r2 = await runImport({ ...opts, forceSimilar: ["almond-oil"] }, deps());
  assert.ok(db.all(Product).some((p) => p.slug === "almond-oil"));
  assert.equal(r2.created.length, 1);
});

test("--fill-empty adds sections/images to existing products but keeps non-empty values", async () => {
  const db = setup();
  const cat = db.all(Category)[0]._id;
  const ginger = db.add(Product, {
    name: "Ginger Root Essential Oil (Fresh)", slug: "ginger-oil", category: cat,
    description: "Owner description", images: [{ public_id: "o1", url: "https://x/1" }],
  });
  const bare = db.add(Product, { name: "Sage Oil", slug: "sage-oil", category: cat });
  const dry = await runImport({ ...base(), fillEmpty: true }, deps());
  assert.ok(dry.wouldFill.some((l) => l.startsWith("Ginger Oil") && /sections/.test(l)));
  assert.equal(ginger.sections.length, 0, "dry run must not change anything");

  const r = await runImport({ ...base(), fillEmpty: true, commit: true, confirmDb: "nni_test" }, deps());
  assert.ok(ginger.sections.length >= 3);
  assert.equal(ginger.description, "Owner description");
  assert.deepEqual(ginger.images.map((i) => i.public_id), ["o1"]);
  assert.ok(bare.description.length > 100 && bare.images.length === 3 && bare.sections.length >= 3);
  assert.equal(r.filled.length, 2);
  // idempotent
  const r2 = await runImport({ ...base(), fillEmpty: true, commit: true, confirmDb: "nni_test" }, deps());
  assert.deepEqual(r2.filled, [], "nothing left to fill on a re-run");
  assert.equal(r2.backup, null, "a no-op fill re-run must not write a backup");
});

test("Cloudinary assets that already exist are reused, not re-uploaded", async () => {
  setup();
  const cloud = fakeCloudinary({ existing: ["naturesnational/oils/garlic-oil-1", "naturesnational/oils/garlic-oil-2", "naturesnational/oils/garlic-oil-3"] });
  const r = await runImport({ ...base(), commit: true, confirmDb: "nni_test" }, deps({ cloudinary: cloud }));
  assert.equal(r.created.length, 38);
  assert.equal(cloud.uploads.length, 111);
  assert.ok(!cloud.uploads.some((u) => u.includes("garlic-oil")));
});

test("an upload failure skips only that product and is reported", async () => {
  const db = setup();
  const cloud = fakeCloudinary({ failFor: ["corn-oil-2"] });
  const r = await runImport({ ...base(), commit: true, confirmDb: "nni_test" }, deps({ cloudinary: cloud }));
  assert.equal(r.created.length, 37);
  assert.equal(r.failures.length, 1);
  assert.match(r.failures[0], /Corn Oil: upload exploded/);
  assert.ok(!db.all(Product).some((p) => p.slug === "corn-oil"));
  // re-run retries only the failed one
  const r2 = await runImport({ ...base(), commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(r2.created.length, 1);
  assert.equal(db.all(Product).length, 38);
});

test("--map-existing maps a Sheet oil onto an existing product (no duplicate, nothing overwritten)", async () => {
  const db = setup();
  const carrier = db.all(Category)[1]._id;
  const sweet = db.add(Product, {
    name: "Organic Sweet Almond Oil", slug: "organic-sweet-almond-oil", category: carrier,
    description: "Owner text", images: [{ public_id: "a1", url: "https://x/a" }],
  });
  const opts = { ...base(), fillEmpty: true, commit: true, confirmDb: "nni_test", mapExisting: { "almond-oil": "organic-sweet-almond-oil" } };
  const r = await runImport(opts, deps());
  assert.ok(!db.all(Product).some((p) => p.slug === "almond-oil"), "no duplicate almond-oil product");
  assert.equal(sweet.description, "Owner text");
  assert.deepEqual(sweet.images.map((i) => i.public_id), ["a1"]);
  assert.ok(sweet.sections.length >= 3, "client sections added to the existing product");
  assert.ok(r.filled.some((f) => f.startsWith("Almond Oil → \"Organic Sweet Almond Oil\"")));
  // a wrong target is reported, not guessed
  const bad = await runImport({ ...base(), mapExisting: { "almond-oil": "does-not-exist" } }, deps());
  assert.ok(bad.problems.some((p) => /does not exist/.test(p)));
});

test("images are found when RAR extraction added wrapper folders (different parents per archive)", async () => {
  setup();
  const nested = fs.mkdtempSync(path.join(os.tmpdir(), "oilnest-"));
  // archive 1 -> <root>/Organic_Essential_Oils_1/Organic Essential Oils/...  (and a doubled wrapper)
  fs.cpSync(path.join(IMAGES, "Organic Essential Oils"), path.join(nested, "Organic_Essential_Oils_1", "Organic Essential Oils", "Organic Essential Oils"), { recursive: true });
  // archive 2 -> <root>/downloads/Organic_Carrier_Oils_1/Organic Carrier Oils/...
  fs.cpSync(path.join(IMAGES, "Organic Carrier Oils"), path.join(nested, "downloads", "Organic_Carrier_Oils_1", "Organic Carrier Oils"), { recursive: true });
  const r = await runImport({ ...base(), imagesDir: nested }, deps());
  assert.deepEqual(r.problems, []);
  assert.equal(r.create.length, 38);
  assert.ok(r.create.every((c) => /, 3 images,/.test(c)), "every oil maps to its 3 images");
  assert.ok(r.pending.some((p) => p.startsWith("Agarwood Oil")));
});

test("a wrong images folder gives one clear PROBLEM naming what it found (and blocks --commit)", async () => {
  setup();
  const wrong = fs.mkdtempSync(path.join(os.tmpdir(), "oilwrong-"));
  fs.mkdirSync(path.join(wrong, "Holiday Photos"));
  const r = await runImport({ ...base(), imagesDir: wrong }, deps());
  assert.match(r.problems[0], /no "Organic Essential Oils" image folder found.*Holiday Photos/);
  await assert.rejects(() => runImport({ ...base(), imagesDir: wrong, commit: true, confirmDb: "nni_test" }, deps()), /No image folders found|Refusing to write/);
});

test("--move-existing: dry run lists moves, commit changes ONLY the category, re-run is a no-op", async () => {
  const db = setup();
  const other = db.add(Category, { name: "Pure and Natural Essential Oils", slug: "pure-and-natural-essential-oils", isActive: true });
  const otherCarrier = db.add(Category, { name: "Carrier Oils", slug: "carrier-oils", isActive: true });
  const [essential, carrier] = db.all(Category);
  const garlic = db.add(Product, {
    name: "Garlic Essential Oil", slug: "garlic-oil", category: other._id,
    description: "Owner description", metaTitle: "Owner title", images: [{ public_id: "g1", url: "https://x/g" }],
  });
  const sweet = db.add(Product, { name: "Organic Sweet Almond Oil", slug: "organic-sweet-almond-oil", category: otherCarrier._id, description: "Sweet" });
  const already = db.add(Product, { name: "Nutmeg Essential Oil", slug: "nutmeg-oil", category: essential._id });
  const unrelated = db.add(Product, { name: "Rose Absolute", slug: "rose-absolute", category: other._id });
  const opts = { ...base(), fillEmpty: true, moveExisting: true, mapExisting: { "almond-oil": "organic-sweet-almond-oil" } };

  // dry run: lists the moves, changes nothing
  const dry = await runImport(opts, deps());
  assert.equal(dry.wouldMove.length, 2);
  assert.ok(dry.wouldMove.some((l) => /Garlic Essential Oil.*Pure and Natural Essential Oils \(pure-and-natural-essential-oils\) → Organic Essential Oil/.test(l)));
  assert.ok(dry.wouldMove.some((l) => /Organic Sweet Almond Oil.*Carrier Oils \(carrier-oils\) → Organic Carrier Oil/.test(l)));
  assert.ok(!dry.wouldMove.some((l) => /Nutmeg/.test(l)), "already in the right category: not listed");
  assert.equal(String(garlic.category), String(other._id), "dry run must not move anything");

  // commit
  const r = await runImport({ ...opts, commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(r.moved.length, 2);
  assert.equal(String(garlic.category), String(essential._id));
  assert.equal(String(sweet.category), String(carrier._id));
  // everything else about the product is untouched
  assert.equal(garlic.slug, "garlic-oil");
  assert.equal(garlic.name, "Garlic Essential Oil");
  assert.equal(garlic.description, "Owner description");
  assert.deepEqual(garlic.images.map((i) => i.public_id), ["g1"]);
  assert.ok(garlic.sections.length >= 3, "fill-empty still added the client's sections");
  // unrelated product and the already-correct one are not touched
  assert.equal(String(unrelated.category), String(other._id));
  assert.equal(String(already.category), String(essential._id));

  // idempotent
  const r2 = await runImport({ ...opts, commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(r2.moved.length, 0);
  assert.equal(r2.wouldMove.length, 0);
  assert.equal(r2.backup, null);
});

test("without --move-existing nothing is moved; --move-existing works without --fill-empty", async () => {
  const db = setup();
  const other = db.add(Category, { name: "Pure and Natural Essential Oils", slug: "pure-and-natural-essential-oils", isActive: true });
  const essential = db.all(Category)[0];
  const garlic = db.add(Product, { name: "Garlic Essential Oil", slug: "garlic-oil", category: other._id, description: "Mine" });
  const r = await runImport({ ...base(), commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(r.wouldMove.length, 0);
  assert.equal(String(garlic.category), String(other._id));

  const r2 = await runImport({ ...base(), moveExisting: true, commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(r2.moved.length, 1);
  assert.equal(String(garlic.category), String(essential._id));
  assert.equal(garlic.sections.length, 0, "move only: no content added without --fill-empty");
  assert.equal(garlic.description, "Mine");
});

test("isLegacyImageUrl recognises the old shop host and relative paths only", () => {
  assert.ok(isLegacyImageUrl("https://www.naturesnaturalindia.com/media/catalog/product/a/b/c.jpg"));
  assert.ok(isLegacyImageUrl("http://naturesnaturalindia.com/x.jpg"));
  assert.ok(isLegacyImageUrl("//www.naturesnaturalindia.com/x.jpg"));
  assert.ok(isLegacyImageUrl("/media/catalog/product/a/b/c.jpg"));
  assert.ok(!isLegacyImageUrl("https://res.cloudinary.com/djflaktzu/image/upload/v1/x.jpg"));
  assert.ok(!isLegacyImageUrl("https://example.com/x.jpg"));
  assert.ok(!isLegacyImageUrl(""));
  assert.ok(!isLegacyImageUrl(undefined));
});

test("--replace-legacy-images replaces ONLY images that all point to the blocked old shop", async () => {
  const db = setup();
  const cat = db.all(Category)[0]._id;
  const legacy = (n) => ({ public_id: "", url: `https://www.naturesnaturalindia.com/media/catalog/product/g/a/garlic_${n}.jpg` });
  const garlic = db.add(Product, { name: "Garlic Essential Oil", slug: "garlic-oil", category: cat, description: "Mine", images: [legacy(1), legacy(2), legacy(3)] });
  const ginger = db.add(Product, { name: "Ginger Root Essential Oil (Fresh)", slug: "ginger-oil", category: cat, images: [{ public_id: "naturesnational/oils/x-1", url: "https://res.cloudinary.com/djflaktzu/x-1.jpg" }, legacy(2)] }); // mixed
  const fennel = db.add(Product, { name: "Fennel Oil", slug: "fennel-oil", category: cat, images: [{ public_id: "c1", url: "https://res.cloudinary.com/djflaktzu/c1.jpg" }] }); // already fine
  const sage = db.add(Product, { name: "Sage Oil", slug: "sage-oil", category: cat, images: [{ public_id: "", url: "/media/catalog/product/s/a/sage.jpg" }] }); // relative legacy
  const unrelated = db.add(Product, { name: "Rose Absolute", slug: "rose-absolute", category: cat, images: [legacy(9)] });
  const opts = { ...base(), replaceLegacyImages: true };

  // dry run lists exactly the right ones and writes nothing
  const dry = await runImport(opts, deps());
  const names = dry.wouldReplaceImages.map((l) => l.split(" → ")[0]).sort();
  assert.deepEqual(names, ["Garlic Oil", "Sage Oil"]);
  assert.equal(garlic.images[0].public_id, "");

  // without the flag nothing happens
  const off = await runImport({ ...base(), commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(off.replacedImages.length, 0);
  assert.equal(garlic.images[0].public_id, "");

  // commit with the flag
  const cloud = fakeCloudinary();
  const r = await runImport({ ...opts, commit: true, confirmDb: "nni_test" }, deps({ cloudinary: cloud }));
  assert.equal(r.replacedImages.length, 2);
  assert.deepEqual(garlic.images.map((i) => i.public_id), [
    "naturesnational/oils/garlic-oil-1", "naturesnational/oils/garlic-oil-2", "naturesnational/oils/garlic-oil-3",
  ]);
  assert.ok(garlic.images.every((i) => i.url.startsWith("https://cdn.test/")));
  assert.equal(garlic.description, "Mine", "only images change");
  assert.equal(garlic.name, "Garlic Essential Oil");
  assert.equal(sage.images.length, 3);
  // mixed, already-fine and unrelated products are untouched
  assert.equal(ginger.images.length, 2);
  assert.equal(ginger.images[1].url.includes("naturesnaturalindia.com"), true);
  assert.equal(fennel.images.length, 1);
  assert.equal(fennel.images[0].public_id, "c1");
  assert.equal(unrelated.images[0].url.includes("naturesnaturalindia.com"), true);

  // the backup keeps the ORIGINAL (old-shop) image list
  const backup = JSON.parse(fs.readFileSync(r.backup, "utf8"));
  const saved = backup.products.find((p) => p.slug === "garlic-oil");
  assert.equal(saved.images.length, 3);
  assert.ok(saved.images.every((i) => i.url.includes("naturesnaturalindia.com")));

  // idempotent: the new images are Cloudinary now, nothing more to replace
  const r2 = await runImport({ ...opts, commit: true, confirmDb: "nni_test" }, deps({ cloudinary: fakeCloudinary() }));
  assert.equal(r2.replacedImages.length, 0);
  assert.equal(r2.backup, null);
});

test("--replace-legacy-images combines with --fill-empty and --move-existing in one pass", async () => {
  const db = setup();
  const other = db.add(Category, { name: "Essential Oils", slug: "pure-and-natural-essential-oils", isActive: true });
  const essential = db.all(Category)[0];
  const p = db.add(Product, {
    name: "Garlic Essential Oil", slug: "garlic-oil", category: other._id, description: "Mine",
    images: [{ public_id: "", url: "https://www.naturesnaturalindia.com/media/x.jpg" }],
  });
  const r = await runImport(
    { ...base(), fillEmpty: true, moveExisting: true, replaceLegacyImages: true, commit: true, confirmDb: "nni_test" },
    deps(),
  );
  assert.deepEqual([r.filled.length, r.moved.length, r.replacedImages.length], [1, 1, 1]);
  assert.equal(String(p.category), String(essential._id));
  assert.ok(p.sections.length >= 3);
  assert.equal(p.images.length, 3);
  assert.equal(p.description, "Mine");
});

test("Liquid Herbal Extracts + Ayurvedic Herbal Oils: 88 products, unreadable docs pending, own categories", async () => {
  const db = setup();
  const full = { ...base(), records: allRecords, imagesDir: IMAGES_WITH_LIQUID };
  const dry = await runImport(full, deps());
  assert.equal(dry.create.length, 88);
  assert.deepEqual(dry.problems, []);
  assert.ok(dry.pending.some((p) => p.startsWith("Lemon Extract")));
  assert.ok(dry.pending.some((p) => p.startsWith("Papaya Extract")));
  assert.ok(dry.pending.some((p) => p.startsWith("Bilva Oil")));
  assert.ok(dry.pending.some((p) => p.startsWith("Mahamasha Oil")));
  assert.equal(dry.nameOnly.length, 0);

  const cloud = fakeCloudinary();
  const r = await runImport({ ...full, commit: true, confirmDb: "nni_test" }, deps({ cloudinary: cloud }));
  assert.equal(r.created.length, 88);
  assert.deepEqual(r.failures, []);
  assert.equal(cloud.uploads.length, 88 * 3);
  const cats = Object.fromEntries(db.all(Category).map((c) => [String(c._id), c.slug]));
  const liquid = db.all(Product).filter((p) => cats[String(p.category)] === "liquid-herbals-extracts");
  assert.equal(liquid.length, 23);
  const heena = liquid.find((p) => p.slug === "heena-extract");
  assert.ok(heena, "sheet name Heena Extract is kept (doc spells it Henna)");
  assert.equal(heena.images.length, 3);
  assert.ok(heena.sections.length >= 3);
  assert.ok(heena.metaDescription.length > 0);
  assert.ok(!db.all(Product).some((p) => /lemon|papaya|bilva|mahamasha/i.test(p.slug)));
  const ayu = db.all(Product).filter((p) => cats[String(p.category)] === "ayurvedic-herbal-oil");
  assert.equal(ayu.length, 27);
  const dhan = ayu.find((p) => p.slug === "dhanavantara-oil");
  assert.ok(dhan && dhan.images.length === 3, "Dhanavantara maps to the 'Dhanvantara' image folder");
  assert.ok(ayu.find((p) => p.slug === "coconut-oil").images.length === 3);
});

test("--set-images swaps the photos of named existing products (incl. a different slug, and ones that already have good images)", async () => {
  const db = setup();
  const cat = db.all(Category)[0]._id;
  const old = (n) => ({ public_id: `natures-national/products/old_${n}`, url: `https://res.cloudinary.com/djflaktzu/old_${n}.jpg` });
  const nutmeg = db.add(Product, { name: "Nutmeg Essential Oil", slug: "nutmeg-oil", category: cat, description: "Mine", images: [old(1), old(2)] });
  const gingerEss = db.add(Product, { name: "Ginger Essential Oil", slug: "ginger-essential-oil", category: cat, images: [old(3)] });
  const almond = db.add(Product, { name: "Organic Sweet Almond Oil", slug: "organic-sweet-almond-oil", category: cat, images: [old(4)] });
  const other = db.add(Product, { name: "Sage Oil", slug: "sage-oil", category: cat, images: [old(5)] });
  const opts = { ...base(), setImages: { "nutmeg-oil": "nutmeg-oil", "ginger-essential-oil": "ginger-oil", "organic-sweet-almond-oil": "almond-oil" } };

  const dry = await runImport(opts, deps());
  assert.equal(dry.wouldSetImages.length, 3);
  assert.deepEqual(dry.problems, []);
  assert.equal(nutmeg.images[0].public_id, "natures-national/products/old_1", "dry run writes nothing");

  const cloud = fakeCloudinary();
  const r = await runImport({ ...opts, commit: true, confirmDb: "nni_test" }, deps({ cloudinary: cloud }));
  assert.equal(r.summary.setImages, 3);
  assert.deepEqual(nutmeg.images.map((i) => i.public_id), [1, 2, 3].map((n) => `naturesnational/oils/nutmeg-oil-${n}`));
  assert.deepEqual(gingerEss.images.map((i) => i.public_id), [1, 2, 3].map((n) => `naturesnational/oils/ginger-oil-${n}`));
  assert.deepEqual(almond.images.map((i) => i.public_id), [1, 2, 3].map((n) => `naturesnational/oils/almond-oil-${n}`));
  assert.equal(nutmeg.description, "Mine", "only images change");
  assert.equal(nutmeg.slug, "nutmeg-oil");
  assert.equal(other.images[0].public_id, "natures-national/products/old_5", "unrelated product untouched");
  assert.equal(r.orphanedImages.length, 3);
  assert.ok(r.orphanedImages[0].includes("old_"), "old images are listed, never deleted");
  const backup = JSON.parse(fs.readFileSync(r.backup, "utf8"));
  assert.equal(backup.products.find((p) => p.slug === "nutmeg-oil").images[0].public_id, "natures-national/products/old_1");

  // idempotent: already on the client's photos -> nothing written, no backup
  const again = await runImport({ ...opts, commit: true, confirmDb: "nni_test" }, deps({ cloudinary: fakeCloudinary() }));
  assert.equal(again.summary.setImages, 0);
  assert.equal(again.backup, null);
  assert.equal(again.unchanged.filter((u) => u.includes("already uses the client's photos")).length, 3);
});

test("--set-images refuses unknown products / oils (PROBLEMS block --commit) and an upload failure leaves the product alone", async () => {
  const db = setup();
  const cat = db.all(Category)[0]._id;
  const garlic = db.add(Product, { name: "Garlic Essential Oil", slug: "garlic-oil", category: cat, images: [{ public_id: "x", url: "https://res.cloudinary.com/djflaktzu/x.jpg" }] });
  const bad = await runImport({ ...base(), setImages: { "no-such-product": "garlic-oil", "garlic-oil": "no-such-oil" } }, deps());
  assert.equal(bad.problems.length, 2);
  await assert.rejects(() => runImport({ ...base(), setImages: { "no-such-product": "garlic-oil" }, commit: true, confirmDb: "nni_test" }, deps()), /Refusing to write/);

  const r = await runImport({ ...base(), setImages: { "garlic-oil": "garlic-oil" }, commit: true, confirmDb: "nni_test" }, deps({ cloudinary: fakeCloudinary({ failFor: ["garlic-oil-2"] }) }));
  assert.equal(r.failures.length, 1);
  assert.equal(garlic.images[0].public_id, "x");
  assert.equal(garlic.images.length, 1);
});

test("--set-images works for the Ayurvedic Aloe Vera product (existing slug differs from the Sheet's)", async () => {
  const db = setup();
  const cat = db.all(Category)[3]._id;
  const aloe = db.add(Product, { name: "Aloe Vera Ayurvedic Herbal Oil", slug: "aloe-vera-ayurvedic-herbal-oil", category: cat, images: [{ public_id: "natures-national/products/q7y", url: "https://res.cloudinary.com/djflaktzu/q7y.jpg" }] });
  const opts = { records: allRecords, imagesDir: IMAGES_WITH_LIQUID, backupDir: fs.mkdtempSync(path.join(os.tmpdir(), "oilbk-")), setImages: { "aloe-vera-ayurvedic-herbal-oil": "aloe-vera" } };
  const dry = await runImport(opts, deps());
  assert.equal(dry.wouldSetImages.length, 1);
  assert.ok(dry.wouldSetImages[0].includes("Aloe Vera Ayurvedic Herbal Oil"));
  const r = await runImport({ ...opts, commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(r.summary.setImages, 1);
  assert.deepEqual(aloe.images.map((i) => i.public_id), [1, 2, 3].map((n) => `naturesnational/oils/aloe-vera-${n}`));
});

test("--only-set-images changes nothing but the named products' photos", async () => {
  const db = setup();
  const cat = db.all(Category)[0]._id;
  const nutmeg = db.add(Product, { name: "Nutmeg Essential Oil", slug: "nutmeg-oil", category: cat, images: [{ public_id: "o", url: "https://res.cloudinary.com/djflaktzu/o.jpg" }] });
  const r = await runImport({ ...base(), setImages: { "nutmeg-oil": "nutmeg-oil" }, onlySetImages: true, fillEmpty: true, commit: true, confirmDb: "nni_test" }, deps());
  assert.equal(r.summary.setImages, 1);
  assert.equal(r.summary.created, 0);
  assert.equal(db.all(Product).length, 1, "no product was created");
  assert.equal(nutmeg.images.length, 3);
  assert.ok(!nutmeg.description, "fill-empty was skipped too");
});
