// Tests for the admin product workflow (validation, create, update, slug
// handling, image ordering, content round-trip). Runs the REAL controllers,
// validators and Mongoose schema; only database I/O is stubbed, so no MongoDB
// or Cloudinary is needed:   node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import Product from "../src/models/Product.js";
import Category from "../src/models/Category.js";
import {
  createProduct,
  getProductById,
  getProducts,
  updateProduct,
} from "../src/controllers/productController.js";
import {
  validateCreateProduct,
  validateUpdateProduct,
} from "../src/middleware/validateProduct.js";
import {
  applyImageOrder,
  sanitizeSections,
} from "../src/utils/productContent.js";

const oid = () => new mongoose.Types.ObjectId();
const categoryId = oid();

function res() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => ((r.statusCode = c), r);
  r.json = (b) => ((r.body = b), r);
  return r;
}

// Runs validator then controller like the Express route does.
async function call(validator, controller, req) {
  const r = res();
  let passed = false;
  validator(req, r, () => (passed = true));
  if (!passed) return r;
  await controller(req, r);
  return r;
}

function stubDb({ existingDoc = null, takenSlugs = [], previousTaken = [] } = {}) {
  const created = [];
  Category.findById = async () => ({ _id: categoryId });
  Product.findOne = (q) => ({
    select: async () => (takenSlugs.includes(q.slug) ? { _id: oid() } : null),
  });
  Product.exists = async (q) => (previousTaken.includes(q.previousSlugs) ? { _id: oid() } : null);
  Product.create = async (data) => {
    const doc = new Product(data);
    await doc.validate();
    created.push(doc);
    return doc;
  };
  Product.findById = (id) => {
    const target = existingDoc ?? created[0];
    const p = Promise.resolve(target);
    p.populate = async () => target;
    return p;
  };
  return created;
}

const legacyDoc = () => {
  const doc = new Product({
    name: "Legacy Lavender Oil",
    slug: "lavender-essential-oil", // Magento-aligned slug != slugify(name)
    category: categoryId,
    description: "Old description",
    overview: "",
    storage: "Keep cool",
    uses: ["a"],
    images: [
      { public_id: "pid1", url: "https://res.cloudinary.com/x/1.jpg" },
      { public_id: "", url: "https://www.naturesnaturalindia.com/media/legacy.jpg" },
      { public_id: "pid3", url: "https://res.cloudinary.com/x/3.jpg" },
    ],
  });
  doc.save = async function () {
    await this.validate();
    return this;
  };
  return doc;
};

const goodSections = [
  {
    heading: "Overview",
    blocks: [
      { type: "paragraph", text: "  Intro text  " },
      { type: "subheading", text: "Sub" },
      { type: "list", items: ["one", "", "two"] },
      { type: "rows", rows: [{ label: "Origin", value: "India" }] },
    ],
  },
];

test("sanitizeSections trims, drops empties and keeps order", () => {
  const { value, error } = sanitizeSections(JSON.stringify(goodSections));
  assert.equal(error, undefined);
  assert.equal(value[0].blocks[0].text, "Intro text");
  assert.deepEqual(value[0].blocks[2].items, ["one", "two"]);
  assert.deepEqual(value[0].blocks.map((b) => b.type), ["paragraph", "subheading", "list", "rows"]);
});

test("sanitizeSections rejects bad input", () => {
  assert.match(sanitizeSections("{nope").error, /not valid JSON/);
  assert.match(sanitizeSections('{"a":1}').error, /must be a list/);
  assert.match(sanitizeSections(JSON.stringify([{ heading: "h", blocks: [{ type: "video" }] }])).error, /unknown content block type/);
  assert.match(
    sanitizeSections(JSON.stringify([{ heading: "h", blocks: [{ type: "rows", rows: [{ label: "a", value: "" }] }] }])).error,
    /both a label and a value/,
  );
  assert.match(sanitizeSections(JSON.stringify([{ heading: "x".repeat(201), blocks: [] }])).error, /heading cannot exceed/);
  assert.equal(sanitizeSections(undefined).value, undefined);
});

test("validators: create requires name+category, caps SEO lengths, parses content", async () => {
  stubDb();
  let r = await call(validateCreateProduct, createProduct, { body: { name: "A" }, files: [] });
  assert.equal(r.statusCode, 400);
  r = await call(validateCreateProduct, createProduct, {
    body: { name: "Almond Oil", category: String(categoryId), metaDescription: "x".repeat(256) },
  });
  assert.equal(r.statusCode, 400);
  assert.match(r.body.message, /255/);
  r = await call(validateCreateProduct, createProduct, {
    body: { name: "Almond Oil", category: String(categoryId), sections: "[{bad" },
  });
  assert.equal(r.statusCode, 400);
});

test("create: stores content, defaults, slug and category; response has content", async () => {
  const created = stubDb();
  const r = await call(validateCreateProduct, createProduct, {
    body: {
      name: " Almond Oil ",
      category: String(categoryId),
      description: "p1\r\n\r\np2",
      metaDescription: "m".repeat(220),
      storage: "Cool",
      specifications: JSON.stringify([{ label: "SG", value: "0.9" }]),
      sections: JSON.stringify(goodSections),
    },
  });
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  const doc = created[0];
  assert.equal(doc.slug, "almond-oil");
  assert.equal(doc.description, "p1\n\np2");
  assert.equal(doc.metaDescription.length, 220);
  assert.equal(doc.sections[0].blocks.length, 4);
  assert.equal(r.body.product.sections[0].blocks[3].rows[0].label, "Origin");
  assert.equal(r.body.product.specifications[0].value, "0.9");
  assert.equal(r.body.product.storage, "Cool");
});

test("update: unchanged name keeps the (legacy) slug and previousSlugs", async () => {
  const doc = legacyDoc();
  stubDb({ existingDoc: doc });
  const r = await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { name: "Legacy Lavender Oil", description: "New desc" },
  });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(doc.slug, "lavender-essential-oil");
  assert.deepEqual([...doc.previousSlugs], []);
  assert.equal(doc.description, "New desc");
});

test("update: genuine rename changes slug and preserves the old one", async () => {
  const doc = legacyDoc();
  stubDb({ existingDoc: doc });
  const r = await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { name: "Lavender Essential Oil Organic" },
  });
  assert.equal(r.statusCode, 200);
  assert.equal(doc.slug, "lavender-essential-oil-organic");
  assert.deepEqual([...doc.previousSlugs], ["lavender-essential-oil"]);
});

test("update: renaming back removes the current slug from previousSlugs", async () => {
  const doc = legacyDoc();
  doc.slug = "new-name";
  doc.name = "New Name";
  doc.previousSlugs = ["lavender-essential-oil"];
  stubDb({ existingDoc: doc });
  // pretend the generated slug for the old name equals a previous slug
  await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { name: "Lavender Essential Oil" },
  });
  assert.equal(doc.slug, "lavender-essential-oil");
  assert.ok(!doc.previousSlugs.includes("lavender-essential-oil"));
  assert.ok(doc.previousSlugs.includes("new-name"));
});

test("update: new slug never collides with another product's previousSlugs", async () => {
  const doc = legacyDoc();
  stubDb({ existingDoc: doc, previousTaken: ["brand-new-oil"] });
  await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { name: "Brand New Oil" },
  });
  assert.notEqual(doc.slug, "brand-new-oil");
  assert.match(doc.slug, /^brand-new-oil-\d+$/);
});

test("update: omitting content fields leaves existing content untouched", async () => {
  const doc = legacyDoc();
  doc.sections = goodSections.map((s) => ({ heading: s.heading, blocks: s.blocks.slice(0, 1) }));
  stubDb({ existingDoc: doc });
  await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { description: "only this" }, // old clients send no sections
  });
  assert.equal(doc.sections.length, 1);
  assert.equal(doc.storage, "Keep cool");
  assert.equal(doc.uses[0], "a");
});

test("update: content fields are saved, empty list clears them", async () => {
  const doc = legacyDoc();
  stubDb({ existingDoc: doc });
  let r = await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { sections: JSON.stringify(goodSections), faqs: "Question 1: a? Answer: b", productCode: "X1" },
  });
  assert.equal(r.statusCode, 200);
  assert.equal(doc.sections[0].blocks[1].text, "Sub");
  assert.equal(doc.productCode, "X1");
  r = await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { sections: "[]" },
  });
  assert.equal(doc.sections.length, 0);
});

test("update: reorder / make-primary and remove legacy (no public_id) image by url", async () => {
  const doc = legacyDoc();
  stubDb({ existingDoc: doc });
  // make 3rd image primary
  let r = await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { imageOrder: JSON.stringify(["pid3", "pid1", "https://www.naturesnaturalindia.com/media/legacy.jpg"]) },
  });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(doc.images.map((i) => i.public_id), ["pid3", "pid1", ""]);
  assert.equal(r.body.product.images[0].public_id, "pid3");
  // remove the legacy image identified by its URL
  r = await call(validateUpdateProduct, updateProduct, {
    params: { id: String(doc._id) },
    body: { removedImageIds: JSON.stringify(["https://www.naturesnaturalindia.com/media/legacy.jpg"]) },
  });
  assert.deepEqual(doc.images.map((i) => i.public_id), ["pid3", "pid1"]);
});

test("applyImageOrder: new uploads, partial / bad order never lose images", () => {
  const ex = [{ public_id: "a", url: "ua" }, { public_id: "b", url: "ub" }];
  const up = [{ public_id: "n0", url: "u0" }, { public_id: "n1", url: "u1" }];
  assert.deepEqual(applyImageOrder(ex, up, undefined).map((i) => i.public_id), ["a", "b", "n0", "n1"]);
  assert.deepEqual(applyImageOrder(ex, up, ["new:1", "a"]).map((i) => i.public_id), ["n1", "a", "b", "n0"]);
  assert.deepEqual(applyImageOrder(ex, up, ["zzz", "b", "b"]).map((i) => i.public_id), ["b", "a", "n0", "n1"]);
});

test("admin GET: detail carries content, list rows stay light", async () => {
  const doc = legacyDoc();
  doc.sections = goodSections;
  Product.findById = (id) => {
    const p = Promise.resolve(doc);
    p.populate = () => p;
    return p;
  };
  let r = res();
  await getProductById({ params: { id: String(doc._id) } }, r);
  assert.ok(r.body.product.sections);
  assert.equal(r.body.product.storage, "Keep cool");

  Product.find = () => ({
    populate: () => ({ sort: () => ({ skip: () => ({ limit: async () => [doc] }) }) }),
  });
  Product.countDocuments = async () => 1;
  r = res();
  await getProducts({ query: {} }, r);
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(r.body.products[0].sections, undefined);
});
