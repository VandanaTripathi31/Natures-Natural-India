// Tests for the oils importer's pure logic: record → product mapping, slugs,
// and the hash used to detect admin edits made after an import.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import mongoose from "mongoose";
import Product from "../src/models/Product.js";
import { buildPayload, hashOf, slugify, titleCase } from "../migration/oils/lib.js";
import { sanitizeSections } from "../src/utils/productContent.js";

const records = JSON.parse(
  fs.readFileSync(new URL("../migration/oils/content.json", import.meta.url), "utf8"),
);
const readable = records.filter((r) => !r.missing);

test("content.json: 93 sheet rows, all with docs, 5 docs unreadable, 88 importable", () => {
  assert.equal(records.length, 93);
  assert.deepEqual(
    records.filter((r) => r.missing && r.docId).map((r) => r.sheetName),
    ["Cade Oil", "Lemon Extract", "Papaya Extract", "Bilva Oil", "Mahamasha Oil"],
  );
  assert.equal(records.filter((r) => r.missing && !r.docId).length, 0);
  assert.equal(readable.length, 88);
  assert.equal(readable.filter((r) => r.tab === "Ayurvedic Herbal Oils").length, 27);
  assert.equal(records.filter((r) => r.tab === "Organic Essential Oils").length, 24);
  assert.equal(records.filter((r) => r.tab === "Organic Carrier Oils").length, 15);
  assert.equal(records.filter((r) => r.tab === "Liquid Herbal Extracts").length, 25);
  assert.equal(readable.filter((r) => r.tab === "Liquid Herbal Extracts").length, 23);
});

test("names → unique, URL-safe slugs", () => {
  const slugs = readable.map((r) => slugify(titleCase(r.sheetName)));
  assert.equal(new Set(slugs).size, slugs.length);
  slugs.forEach((s) => assert.match(s, /^[a-z0-9]+(-[a-z0-9]+)*$/));
  assert.ok(slugs.includes("almond-oil") && slugs.includes("rosehip-seed-oil"));
});

test("every importable record yields a schema-valid product with content", async () => {
  for (const rec of readable) {
    const payload = buildPayload(rec);
    assert.ok(payload.description.length > 100, rec.sheetName);
    assert.ok(payload.sections.length >= 3, rec.sheetName);
    const doc = new Product({
      name: titleCase(rec.sheetName),
      slug: slugify(rec.sheetName),
      category: new mongoose.Types.ObjectId(),
      ...payload,
      images: [{ public_id: "a", url: "b" }],
    });
    await doc.validate();
  }
});

test("hash is stable across a stored round-trip and a no-op admin save", () => {
  const rec = readable.find((r) => r.sheetName === "Almond oil");
  const payload = buildPayload(rec);
  const doc = new Product({
    name: "Almond Oil",
    slug: "almond-oil",
    category: new mongoose.Types.ObjectId(),
    ...payload,
  });
  const imported = hashOf(payload);
  assert.equal(hashOf(doc.toObject()), imported);

  // admin opens the product and saves without changing content
  const viaAdmin = sanitizeSections(JSON.stringify(doc.toObject().sections)).value;
  doc.sections = viaAdmin;
  assert.equal(hashOf(doc.toObject()), imported);
});

test("hash changes when an admin edits imported content", () => {
  const rec = readable.find((r) => r.sheetName === "Almond oil");
  const payload = buildPayload(rec);
  const imported = hashOf(payload);
  const doc = new Product({
    name: "Almond Oil",
    slug: "almond-oil",
    category: new mongoose.Types.ObjectId(),
    ...payload,
  });

  const edited = structuredClone(doc.toObject().sections);
  edited[0].blocks[0].text += " (edited)";
  doc.sections = edited;
  assert.notEqual(hashOf(doc.toObject()), imported);

  const d2 = new Product({ name: "Almond Oil", slug: "a", category: new mongoose.Types.ObjectId(), ...payload });
  d2.description = "Changed in admin";
  assert.notEqual(hashOf(d2.toObject()), imported);
});
