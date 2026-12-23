// Tests for the admin blog workflow: HTML sanitising (checked against every
// migrated post), slug rules and redirects, content preservation on edit,
// featured / inline image handling, delete safety, the public redirect lookup
// and admin-only access. Real controllers, validators and Mongoose schemas
// run; the database is the in-memory fake and Cloudinary is replaced by a
// recorder.   node --test test/
import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import http from "http";
import express from "express";
import mongoose from "mongoose";

import Blog from "../src/models/Blog.js";
import BlogCategory from "../src/models/BlogCategory.js";
import Product from "../src/models/Product.js";
import Category from "../src/models/Category.js";
import { createBlogHandlers } from "../src/controllers/blogController.js";
import { getPublicBlogBySlug, getPublicBlogs } from "../src/controllers/publicBlogController.js";
import blogRoutes from "../src/routes/blogRoutes.js";
import {
  validateBlogCategory,
  validateBlogStatus,
  validateCreateBlog,
  validateUpdateBlog,
} from "../src/middleware/validateBlog.js";
import {
  cloudinaryPublicIdFromUrl,
  createUniqueBlogSlug,
  findSlugOwner,
  ownedContentImages,
  sameContent,
  sanitizeBlogContent,
  slugFromTitle,
} from "../src/utils/blogContent.js";
import { parseInserts } from "../migration/lib/sql-dump.js";
import { installFakeDb } from "./support/fakeDb.js";

const oid = () => new mongoose.Types.ObjectId();

function res() {
  const r = { statusCode: 200, body: null };
  r.status = (c) => ((r.statusCode = c), r);
  r.json = (b) => ((r.body = b), r);
  return r;
}

async function run(validator, controller, req) {
  const r = res();
  let passed = true;
  if (validator) {
    passed = false;
    validator(req, r, () => (passed = true));
  }
  if (!passed) return r;
  await controller(req, r);
  return r;
}

function setup() {
  const db = installFakeDb({ models: [Blog, BlogCategory, Product, Category] });
  const uploads = [];
  const deleted = [];
  let failDelete = false;
  let n = 0;
  const handlers = createBlogHandlers({
    uploadImageBuffer: async (_buf, folder) => {
      n += 1;
      const public_id = `${folder}/img-${n}`;
      uploads.push(public_id);
      return { public_id, url: `https://res.cloudinary.com/demo/image/upload/v1/${public_id}.jpg` };
    },
    deleteImage: async (id) => {
      if (failDelete) throw new Error("cloudinary down");
      deleted.push(id);
    },
    log: { error() {} },
  });
  return { db, handlers, uploads, deleted, failDeletes: (v) => (failDelete = v) };
}

const file = { buffer: Buffer.from("x") };

// A post shaped like a migrated one: mixed-case slug, legacy image URL, no
// public_id, table, inline styles, CRLF line endings.
const LEGACY_HTML =
  '<h2 style="text-align: justify;">Intro</h2>\r\n<p dir="ltr"><span style="color:#333;font-size:14px">Hello &rsquo;world&rsquo;</span></p>' +
  '<table border="1" cellpadding="2"><colgroup><col width="50%"><col width="50%"></colgroup><tbody><tr><td align="center">A</td><td>B</td></tr></tbody></table>' +
  '<p><img alt="x" src="https://www.naturesnaturalindia.com/media/wysiwyg/a.jpg" referrerpolicy="no-referrer"></p>';

function addLegacyPost(db, extra = {}) {
  return db.add(Blog, {
    title: "Authentic Bulk Castor Oil",
    slug: "authentic-bulk-castor-oil-quality-testing-guide-for-Importers-and-Manufacturers",
    content: LEGACY_HTML,
    excerpt: "Old excerpt",
    image: { public_id: "", url: "https://www.naturesnaturalindia.com/media/wysiwyg/a.jpg" },
    author: "Natures Natural",
    tags: ["Castor Oil"],
    isActive: true,
    publishedAt: new Date("2026-07-30T06:37:26Z"),
    legacyId: 12,
    ...extra,
  });
}

// ---------------------------------------------------------------- sanitiser

test("sanitiser keeps tables, inline styles, classes, align/dir/data attributes and image attributes", () => {
  const html =
    '<div class="a" data-id="3"><table border="1" cellpadding="1" cellspacing="0" width="100%"><colgroup><col width="10%"></colgroup><tbody><tr><td colspan="2" align="center" style="text-align:center;background-color:#eee;padding:4px">x</td></tr></tbody></table>' +
    '<p dir="ltr" lang="en"><a href="https://a.com/x" target="_blank" title="t">l</a> <img src="/media/x.jpg" alt="a" width="10" height="10" loading="lazy" referrerpolicy="no-referrer"></p>' +
    '<ol start="3" type="a"><li>1</li></ol></div>';
  const out = sanitizeBlogContent(html);
  for (const keep of [
    'class="a"', 'data-id="3"', 'border="1"', "<colgroup>", 'colspan="2"', 'align="center"',
    "text-align:center", "background-color:#eee", "padding:4px", 'dir="ltr"', 'lang="en"',
    'target="_blank"', 'src="/media/x.jpg"', 'alt="a"', 'referrerpolicy="no-referrer"', 'loading="lazy"',
    'start="3"',
  ]) {
    assert.ok(out.includes(keep), `lost ${keep}`);
  }
});

test("sanitiser removes scripts, handlers, javascript: links, iframes, style tags and dangerous CSS", () => {
  const out = sanitizeBlogContent(
    '<p onclick="x()">a</p><script>alert(1)</script><iframe src="https://evil.test"></iframe>' +
      '<style>body{display:none}</style><a href="javascript:alert(1)">b</a>' +
      '<img src="x" onerror="alert(1)"><div style="background:url(http://evil.test/x.png);color:red;position:fixed">c</div>' +
      '<form action="/x"><input name="a"></form><object data="x"></object>',
  );
  assert.ok(!/script|onclick|onerror|iframe|<style|javascript:|<form|<input|<object|url\(|position/i.test(out), out);
  assert.ok(out.includes("color:red"));
  assert.ok(out.includes(">a</p>") && out.includes(">b</a>") && out.includes(">c</div>"));
});

test("sanitiser is idempotent and sameContent ignores line-ending differences", () => {
  const once = sanitizeBlogContent(LEGACY_HTML);
  assert.equal(sanitizeBlogContent(once), once);
  assert.ok(sameContent("a\r\nb", "a\nb"));
  assert.ok(!sameContent("a\nb", "a\nc"));
});

test("every migrated post survives sanitising with no tag, attribute, style or text loss", () => {
  const SITE = "https://www.naturesnaturalindia.com";
  const legacy = (h) =>
    h
      .replace(/\{\{media url=(["'])(.*?)\1\}\}/g, (_m, _q, p) => `${SITE}/media/${p.replace(/^\/+/, "")}`)
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/\son\w+\s*=\s*(".*?"|'.*?'|[^\s>]+)/gi, "")
      .replace(/<img(?![^>]*\breferrerpolicy=)([^>]*)>/gi, '<img$1 referrerpolicy="no-referrer">');
  const inventory = (h) => {
    const out = new Map();
    const bump = (k) => out.set(k, (out.get(k) ?? 0) + 1);
    for (const m of h.matchAll(/<\s*([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g)) {
      bump(`tag:${m[1].toLowerCase()}`);
      for (const a of m[2].matchAll(/\s([a-zA-Z:-]+)\s*=/g)) bump(`attr:${a[1].toLowerCase()}`);
      for (const st of m[2].matchAll(/style\s*=\s*"([^"]*)"/gi)) {
        for (const p of st[1].split(";")) {
          const k = p.split(":")[0].trim().toLowerCase();
          if (k) bump(`style:${k}`);
        }
      }
    }
    return out;
  };
  const rows = parseInserts(
    fs.readFileSync(new URL("../migration/data/blog-source.sql", import.meta.url), "utf8"),
    "aw_blog",
  );
  assert.equal(rows.length, 92);
  const lost = [];
  for (const row of rows) {
    const before = legacy(row.post_content || "");
    const after = sanitizeBlogContent(before);
    const a = inventory(before);
    const b = inventory(after);
    for (const [k, count] of a) if ((b.get(k) ?? 0) < count) lost.push(`${row.identifier}: ${k}`);
    assert.equal(sanitizeBlogContent(after), after, `${row.identifier} not idempotent`);
  }
  assert.deepEqual(lost, []);
});

// -------------------------------------------------------------------- slugs

test("slugFromTitle builds a lowercase URL slug", () => {
  assert.equal(slugFromTitle("  Authentic Bulk Castor Oil: Quality Testing! "), "authentic-bulk-castor-oil-quality-testing");
  assert.equal(slugFromTitle("!!!"), "");
});

test("slug uniqueness is case-insensitive and covers previous slugs", async () => {
  const { db } = setup();
  addLegacyPost(db, { previousSlugs: ["old-castor-url"] });
  const upper = "authentic-bulk-castor-oil-quality-testing-guide-for-importers-and-manufacturers";
  assert.ok(await findSlugOwner(Blog, upper), "lower-case twin of a mixed-case slug must be taken");
  assert.ok(await findSlugOwner(Blog, "OLD-castor-url"), "previous slugs are reserved too");
  assert.equal(await findSlugOwner(Blog, upper, db.all(Blog)[0]._id), null, "a post does not clash with itself");
  assert.equal(await createUniqueBlogSlug(Blog, "old-castor-url"), "old-castor-url-2");
});

test("cloudinaryPublicIdFromUrl and ownedContentImages only recognise images from the blog-content folder", () => {
  assert.equal(
    cloudinaryPublicIdFromUrl("https://res.cloudinary.com/demo/image/upload/v123/naturesnational/blog/content/a-b.jpg"),
    "naturesnational/blog/content/a-b",
  );
  assert.equal(cloudinaryPublicIdFromUrl("https://www.naturesnaturalindia.com/media/x.jpg"), null);
  const owned = ownedContentImages(
    '<img src="https://res.cloudinary.com/demo/image/upload/v1/naturesnational/blog/content/x.jpg">' +
      '<img src="https://res.cloudinary.com/demo/image/upload/v1/naturesnational/products/p.jpg">' +
      '<img src="https://www.naturesnaturalindia.com/media/y.jpg">',
  );
  assert.deepEqual(owned.map((i) => i.publicId), ["naturesnational/blog/content/x"]);
});

// --------------------------------------------------------------- validation

test("validators reject bad slugs, over-long SEO fields, bad categories and invalid dates", () => {
  const bad = (body, validator = validateCreateBlog) => {
    const r = res();
    validator({ body }, r, () => {});
    return r;
  };
  assert.equal(bad({}).statusCode, 400);
  assert.match(bad({ title: "T", slug: "has space" }).body.message, /slug/i);
  assert.match(bad({ title: "T", metaTitle: "x".repeat(71) }).body.message, /70/);
  assert.match(bad({ title: "T", metaDescription: "x".repeat(256) }).body.message, /255/);
  assert.match(bad({ title: "T", categories: "not-an-id" }).body.message, /category/i);
  assert.match(bad({ title: "T", publishedAt: "nope" }).body.message, /date/i);
  assert.equal(bad({ title: "" }, validateUpdateBlog).statusCode, 400);
  assert.equal(bad({}, validateBlogStatus).statusCode, 400);
  assert.equal(bad({ title: "  " }, validateBlogCategory).statusCode, 400);
  const ok = res();
  const body = { title: " Hi ", tags: "a, b ,a", categories: "[]", isActive: "false" };
  validateCreateBlog({ body }, ok, () => {});
  assert.deepEqual(body.tags, ["a", "b"]);
  assert.equal(body.isActive, false);
  assert.equal(body.title, "Hi");
});

// ------------------------------------------------------------- create / list

test("create: auto slug is lowercase and unique, sanitises content, uploads the featured image, sets the publish date", async () => {
  const { db, handlers, uploads } = setup();
  const cat = db.add(BlogCategory, { title: "Oils", slug: "oils" });
  const make = (extra = {}) => ({
    body: { title: "Castor Oil Guide", content: '<p>hi</p><script>alert(1)</script>', categories: [String(cat._id)], tags: ["a"], ...extra },
    file,
  });

  let r = await run(validateCreateBlog, handlers.createBlog, make());
  assert.equal(r.statusCode, 201, JSON.stringify(r.body));
  assert.equal(r.body.blog.slug, "castor-oil-guide");
  assert.equal(r.body.blog.content, "<p>hi</p>");
  assert.equal(r.body.blog.categories[0].title, "Oils");
  assert.equal(r.body.blog.isActive, true);
  assert.ok(r.body.blog.publishedAt);
  assert.match(r.body.blog.image.public_id, /^naturesnational\/blog\/img-/);
  assert.equal(uploads.length, 1);

  r = await run(validateCreateBlog, handlers.createBlog, make());
  assert.equal(r.body.blog.slug, "castor-oil-guide-2");

  r = await run(validateCreateBlog, handlers.createBlog, make({ slug: "CASTOR-OIL-GUIDE" }));
  assert.equal(r.statusCode, 409);
  assert.match(r.body.message, /\/blog\/castor-oil-guide/);

  r = await run(validateCreateBlog, handlers.createBlog, { body: { title: "Draft post", isActive: "false" } });
  assert.equal(r.body.blog.isActive, false);
  assert.equal(r.body.blog.publishedAt, null);
  assert.equal(db.all(Blog).length, 3);
});

test("create: unknown category is refused and nothing is saved or uploaded", async () => {
  const { db, handlers, uploads } = setup();
  const r = await run(validateCreateBlog, handlers.createBlog, {
    body: { title: "X", categories: [String(oid())] },
    file,
  });
  assert.equal(r.statusCode, 400);
  assert.equal(db.all(Blog).length, 0);
  assert.equal(uploads.length, 0);
});

test("list: light rows (no content), title search and status filter", async () => {
  const { db, handlers } = setup();
  addLegacyPost(db);
  db.add(Blog, { title: "Lavender Draft", slug: "lavender-draft", content: "<p>z</p>", isActive: false });
  db.add(Blog, { title: "Rose Oil", slug: "rose-oil", content: "<p>r</p>", isActive: true, publishedAt: new Date() });

  let r = await run(null, handlers.getBlogs, { query: {} });
  assert.equal(r.body.pagination.total, 3);
  assert.ok(r.body.blogs.every((b) => b.content === undefined));
  r = await run(null, handlers.getBlogs, { query: { search: "lavender" } });
  assert.deepEqual(r.body.blogs.map((b) => b.slug), ["lavender-draft"]);
  r = await run(null, handlers.getBlogs, { query: { status: "draft" } });
  assert.equal(r.body.blogs.length, 1);
  r = await run(null, handlers.getBlogs, { query: { status: "published" } });
  assert.equal(r.body.blogs.length, 2);
  r = await run(null, handlers.getBlogById, { params: { id: String(db.all(Blog)[0]._id) } });
  assert.equal(r.body.blog.content, LEGACY_HTML, "detail returns the stored HTML untouched");
});

// -------------------------------------------------------------------- edit

test("edit: saving a legacy post without changing its content leaves the HTML byte-for-byte as it was", async () => {
  const { db, handlers } = setup();
  const post = addLegacyPost(db);
  const originalSlug = post.slug;
  // The browser textarea hands back the same text with LF line endings.
  const r = await run(validateUpdateBlog, handlers.updateBlog, {
    params: { id: String(post._id) },
    body: { title: "Authentic Bulk Castor Oil (updated)", content: LEGACY_HTML.replace(/\r\n/g, "\n"), metaTitle: "New meta" },
  });
  assert.equal(r.statusCode, 200, JSON.stringify(r.body));
  assert.equal(post.content, LEGACY_HTML, "content must not be re-serialised");
  assert.equal(post.slug, originalSlug, "changing the title never changes the slug");
  assert.deepEqual(post.previousSlugs, []);
  assert.equal(post.title, "Authentic Bulk Castor Oil (updated)");
  assert.equal(post.legacyId, 12);
  assert.equal(post.image.url, "https://www.naturesnaturalindia.com/media/wysiwyg/a.jpg");
});

test("edit: changed content is sanitised and saved", async () => {
  const { db, handlers } = setup();
  const post = addLegacyPost(db);
  const html = LEGACY_HTML + '<p onmouseover="x()">more</p>';
  const r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id: String(post._id) }, body: { content: html } });
  assert.equal(r.statusCode, 200);
  assert.ok(post.content.includes("more</p>") && !post.content.includes("onmouseover"));
  assert.ok(post.content.includes("<colgroup>") && post.content.includes('style="text-align:justify"'));
});

test("edit: changing the slug keeps the old URL as a redirect, reverting removes it, duplicates are refused", async () => {
  const { db, handlers } = setup();
  const post = addLegacyPost(db);
  db.add(Blog, { title: "Other", slug: "other-post", content: "", isActive: true });
  const oldSlug = post.slug;
  const id = String(post._id);

  let r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id }, body: { slug: "castor-oil-testing-guide" } });
  assert.equal(r.statusCode, 200);
  assert.equal(post.slug, "castor-oil-testing-guide");
  assert.deepEqual(post.previousSlugs, [oldSlug]);

  r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id }, body: { slug: "OTHER-post" } });
  assert.equal(r.statusCode, 409);
  assert.equal(post.slug, "castor-oil-testing-guide");

  r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id }, body: { slug: oldSlug } });
  assert.equal(post.slug, oldSlug);
  assert.deepEqual(post.previousSlugs, ["castor-oil-testing-guide"]);
});

test("public API: an old slug answers 404 with redirectTo (published posts only); other lookups unchanged", async () => {
  const { db } = setup();
  db.add(Blog, { title: "Moved", slug: "new-url", previousSlugs: ["Old-URL"], content: "<p>x</p>", isActive: true, imageAlt: "alt text" });
  db.add(Blog, { title: "Hidden", slug: "hidden-now", previousSlugs: ["hidden-before"], content: "", isActive: false });
  const get = async (slug) => {
    const r = res();
    await getPublicBlogBySlug({ params: { slug } }, r);
    return r;
  };
  let r = await get("Old-URL");
  assert.equal(r.statusCode, 404);
  assert.equal(r.body.redirectTo, "new-url");
  assert.equal((await get("old-url")).body.redirectTo, undefined, "previous slugs match exactly, as current slugs do");
  r = await get("hidden-before");
  assert.equal(r.statusCode, 404);
  assert.equal(r.body.redirectTo, undefined, "a draft never leaks a redirect");
  assert.equal((await get("hidden-now")).statusCode, 404, "drafts stay hidden");
  assert.equal((await get("nope")).body.message, "Blog not found");
  r = await get("new-url");
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.blog.imageAlt, "alt text");
  assert.equal(r.body.blog.content, "<p>x</p>");
});

test("public list shows a newly published post and hides drafts", async () => {
  const { db, handlers } = setup();
  const created = await run(validateCreateBlog, handlers.createBlog, { body: { title: "Fresh Post", content: "<p>a</p>" } });
  await run(validateCreateBlog, handlers.createBlog, { body: { title: "Draft Post", isActive: false } });
  const r = res();
  await getPublicBlogs({ query: {} }, r);
  assert.deepEqual(r.body.blogs.map((b) => b.slug), ["fresh-post"]);
  assert.equal(created.body.blog.slug, "fresh-post");
  assert.equal(db.all(Blog).length, 2);
});

test("status: publishing stamps a publish date once, drafts keep theirs", async () => {
  const { db, handlers } = setup();
  const draft = db.add(Blog, { title: "D", slug: "d", content: "", isActive: false });
  let r = await run(validateBlogStatus, handlers.toggleBlogStatus, { params: { id: String(draft._id) }, body: { isActive: true } });
  assert.equal(r.body.blog.isActive, true);
  const stamped = r.body.blog.publishedAt;
  assert.ok(stamped);
  r = await run(validateBlogStatus, handlers.toggleBlogStatus, { params: { id: String(draft._id) }, body: { isActive: "false" } });
  assert.equal(r.body.blog.isActive, false);
  assert.equal(String(r.body.blog.publishedAt), String(stamped));
});

// ------------------------------------------------------------------- images

test("featured image replace: new image saved first, old Cloudinary image removed only when unused", async () => {
  const { db, handlers, deleted } = setup();
  const cat = db.add(Category, { name: "C", slug: "c" });
  const mine = addLegacyPost(db, { image: { public_id: "naturesnational/blog/post-1", url: "https://res.cloudinary.com/demo/image/upload/v1/naturesnational/blog/post-1.jpg" } });
  const id = String(mine._id);

  let r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id }, body: {}, file });
  assert.equal(r.statusCode, 200);
  assert.notEqual(mine.image.public_id, "naturesnational/blog/post-1");
  assert.deepEqual(deleted, ["naturesnational/blog/post-1"]);

  // an image another blog / a product still uses is never deleted
  const shared = mine.image;
  db.add(Blog, { title: "Other", slug: "other", content: "", image: { public_id: shared.public_id, url: shared.url } });
  r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id }, body: {}, file });
  assert.equal(r.statusCode, 200);
  assert.ok(!deleted.includes(shared.public_id), "image still used by another blog");

  const inProduct = mine.image;
  db.add(Product, { name: "P", slug: "p", category: cat._id, images: [{ public_id: inProduct.public_id, url: inProduct.url }] });
  r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id }, body: {}, file });
  assert.ok(!deleted.includes(inProduct.public_id), "image still used by a product");
});

test("featured image: legacy (no public_id) images are never sent to Cloudinary; removal clears the image; delete failures do not fail the request", async () => {
  const { db, handlers, deleted, failDeletes } = setup();
  const legacy = addLegacyPost(db);
  let r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id: String(legacy._id) }, body: {}, file });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(deleted, [], "old-shop image has no Cloudinary id: nothing deleted");

  failDeletes(true);
  const own = db.add(Blog, { title: "Own", slug: "own", content: "", image: { public_id: "naturesnational/blog/own", url: "https://res.cloudinary.com/demo/image/upload/v1/naturesnational/blog/own.jpg" } });
  r = await run(validateUpdateBlog, handlers.updateBlog, { params: { id: String(own._id) }, body: { removeImage: "true" } });
  assert.equal(r.statusCode, 200, "Cloudinary failure must not fail the save");
  assert.equal(r.body.blog.image, null);
});

test("inline image upload returns a URL in the blog-content folder", async () => {
  const { handlers, uploads } = setup();
  let r = await run(null, handlers.uploadContentImage, {});
  assert.equal(r.statusCode, 400);
  r = await run(null, handlers.uploadContentImage, { file });
  assert.equal(r.statusCode, 201);
  assert.match(r.body.image.public_id, /^naturesnational\/blog\/content\//);
  assert.equal(uploads.length, 1);
});

// ------------------------------------------------------------------- delete

test("delete: removes only the chosen blog; its unused images go, shared and legacy images stay", async () => {
  const { db, handlers, deleted } = setup();
  const url = (id) => `https://res.cloudinary.com/demo/image/upload/v1/${id}.jpg`;
  const featured = "naturesnational/blog/post-9";
  const inlineUnused = "naturesnational/blog/content/unused";
  const inlineShared = "naturesnational/blog/content/shared";
  const doomed = db.add(Blog, {
    title: "Doomed", slug: "doomed", isActive: true,
    image: { public_id: featured, url: url(featured) },
    content: `<img src="${url(inlineUnused)}"><img src="${url(inlineShared)}"><img src="https://www.naturesnaturalindia.com/media/old.jpg">`,
  });
  const keeper = db.add(Blog, { title: "Keeper", slug: "keeper", content: `<img src="${url(inlineShared)}">` });
  const legacy = addLegacyPost(db);

  const r = await run(null, handlers.deleteBlog, { params: { id: String(doomed._id) } });
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body.images, { deleted: 2, keptInUse: 1, failed: 0 });
  assert.deepEqual(deleted.sort(), [featured, inlineUnused].sort());
  assert.deepEqual(db.all(Blog).map((b) => b.slug), ["keeper", legacy.slug]);
  assert.ok(db.all(Blog).includes(keeper));
  assert.equal((await run(null, handlers.deleteBlog, { params: { id: String(doomed._id) } })).statusCode, 404);
});

// -------------------------------------------------------------- categories

test("blog categories: list and create (duplicate names refused)", async () => {
  const { db, handlers } = setup();
  db.add(BlogCategory, { title: "Essential Oils", slug: "essential-oils", sortOrder: 1 });
  let r = await run(validateBlogCategory, handlers.createBlogCategory, { body: { title: "Carrier Oils" } });
  assert.equal(r.statusCode, 201);
  assert.equal(r.body.category.slug, "carrier-oils");
  r = await run(validateBlogCategory, handlers.createBlogCategory, { body: { title: "carrier  oils" } });
  assert.equal(r.statusCode, 409);
  r = await run(null, handlers.getBlogCategories, {});
  assert.equal(r.body.categories.length, 2);
});

// ------------------------------------------------------------------ access

test("every blog admin endpoint rejects requests without an admin token", async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/blogs", blogRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/blogs`;
  const id = String(oid());
  try {
    for (const [method, path] of [
      ["GET", ""], ["GET", `/${id}`], ["POST", ""], ["PUT", `/${id}`], ["PATCH", `/${id}/status`],
      ["DELETE", `/${id}`], ["POST", "/images"], ["GET", "/categories"], ["POST", "/categories"],
    ]) {
      const response = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" || method === "DELETE" ? undefined : "{}" });
      assert.equal(response.status, 401, `${method} ${path || "/"}`);
      const bad = await fetch(base + path, { method, headers: { Authorization: "Bearer nonsense" }, body: method === "GET" || method === "DELETE" ? undefined : "{}" });
      assert.equal(bad.status, 401, `${method} ${path || "/"} with a bad token`);
    }
  } finally {
    server.close();
  }
});
