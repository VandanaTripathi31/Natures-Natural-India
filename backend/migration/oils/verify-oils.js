// Verifies the imported oils through the PUBLIC API (the same endpoints the
// website uses) — no database access needed. Run it against your local or
// deployed backend AFTER an import:
//
//   npm run verify:oils -- --api http://localhost:5000
//   npm run verify:oils -- --api http://localhost:5000 --skip-images
//   npm run verify:oils -- --api ... --alias almond-oil=organic-sweet-almond-oil
//       (an oil that was mapped onto an existing product with another slug)
//
// For each of the 38 oils with client content it checks: the product exists,
// sits in the correct category (and in no other), has its detailed content
// sections (compared with the client's document structure), a description,
// 3 images with a primary image, and (unless --skip-images) that every image
// URL really loads. It also checks both category listings for duplicate
// names/slugs and prints the per-category breakdown. Exit code 1 on failure.
import fs from "fs";
import path from "path";
import { fileURLToPath, pathToFileURL } from "url";
import { IMPORT_TABS, TABS, buildPayload, key, slugify, titleCase } from "./lib.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function listCategory(fetchFn, api, slug) {
  const products = [];
  for (let page = 1; page < 20; page += 1) {
    const data = await getJson(fetchFn, `${api}/api/public/categories/${slug}?page=${page}&limit=50`);
    products.push(...(data.products ?? []));
    if (page >= (data.pagination?.pages ?? 1)) break;
  }
  return products;
}

export async function runVerify({ api, records, fetchFn = fetch, checkImages = true, aliases = {} }) {
  const base = api.replace(/\/+$/, "");
  const result = { api: base, checks: [], failures: [], breakdown: {}, totals: {} };
  const fail = (m) => result.failures.push(m);

  const categories = (await getJson(fetchFn, `${base}/api/public/categories`)).categories ?? [];
  const catSlugs = categories.map((c) => c.slug);
  const listings = {};
  const tabsInUse = IMPORT_TABS.filter((t) => records.some((r) => r.tab === t && !r.missing));
  for (const tab of tabsInUse) {
    const slug = TABS[tab].categorySlug;
    if (!catSlugs.includes(slug)) {
      fail(`category "${slug}" is missing from /api/public/categories (the Oils menu would not show it)`);
      listings[slug] = [];
      continue;
    }
    listings[slug] = await listCategory(fetchFn, base, slug);
  }

  // duplicates inside / across the two category listings
  const seen = new Map();
  for (const [slug, list] of Object.entries(listings)) {
    result.breakdown[slug] = list.length;
    for (const p of list) {
      for (const id of [`slug:${p.slug}`, `name:${key(p.name)}`]) {
        if (seen.has(id)) fail(`duplicate ${id.split(":")[0]} "${id.split(":")[1]}" in ${slug} and ${seen.get(id)}`);
        else seen.set(id, slug);
      }
    }
  }

  const importable = records.filter((r) => !r.missing);
  let complete = 0;
  for (const rec of importable) {
    const name = titleCase(rec.sheetName);
    const expectedCat = TABS[rec.tab].categorySlug;
    const wantedSlug = aliases[slugify(name)] ?? slugify(name);
    const find = (list) => list.find((p) => p.slug === wantedSlug || (!aliases[slugify(name)] && key(p.name) === key(name)));
    const otherCat = Object.keys(listings).find((s) => s !== expectedCat && find(listings[s]));
    const hit = find(listings[expectedCat]);
    const row = { name, expectedCat, ok: true, notes: [] };
    if (!hit) {
      row.ok = false;
      row.notes.push(otherCat ? `found under WRONG category ${otherCat}` : "not found in its category listing");
      if (otherCat) fail(`${name}: appears under the wrong category (${otherCat})`);
      else fail(`${name}: not found under ${expectedCat}`);
      result.checks.push(row);
      continue;
    }
    if (otherCat) fail(`${name}: also appears under ${otherCat}`);
    let detail;
    try {
      detail = (await getJson(fetchFn, `${base}/api/public/products/${hit.slug}`)).product;
    } catch (e) {
      row.ok = false;
      fail(`${name}: product detail failed (${e.message})`);
      result.checks.push(row);
      continue;
    }
    if (detail.category?.slug !== expectedCat) fail(`${name}: detail says category "${detail.category?.slug}", expected ${expectedCat}`);
    const expected = buildPayload(rec);
    const gotHeadings = (detail.sections ?? []).map((s) => s.heading);
    const wantHeadings = expected.sections.map((s) => s.heading);
    const hasSections = (detail.sections ?? []).length > 0;
    const sameStructure = JSON.stringify(gotHeadings) === JSON.stringify(wantHeadings);
    if (!detail.description?.trim()) { row.notes.push("no description"); fail(`${name}: empty description`); }
    if (!hasSections) { row.notes.push("no detailed sections"); fail(`${name}: no detailed content sections`); }
    else if (!sameStructure) row.notes.push("sections differ from the client document (existing product content kept?)");
    const images = detail.images ?? [];
    if (images.length === 0) { row.notes.push("no images"); fail(`${name}: no images`); }
    else if (images.length < 3) row.notes.push(`only ${images.length} image(s)`);
    if (checkImages) {
      for (const [i, img] of images.entries()) {
        try {
          const r = await fetchFn(img.url, { method: "GET" });
          const type = r.headers.get("content-type") || "";
          if (!r.ok || !type.startsWith("image/")) { row.notes.push(`image ${i + 1} does not load`); fail(`${name}: image ${i + 1} (${img.url}) did not load (HTTP ${r.status})`); }
        } catch (e) {
          row.notes.push(`image ${i + 1} unreachable`);
          fail(`${name}: image ${i + 1} unreachable (${e.message})`);
        }
      }
    }
    row.slug = hit.slug;
    row.sections = (detail.sections ?? []).length;
    row.images = images.length;
    row.primaryImage = images[0]?.url ?? null;
    row.ok = row.notes.every((n) => /differ from the client document|only \d image/.test(n));
    if (hasSections && sameStructure && images.length >= 3 && detail.description?.trim()) complete += 1;
    result.checks.push(row);
  }
  result.totals = {
    expectedOils: importable.length,
    foundOils: result.checks.filter((c) => c.slug).length,
    completeContentAndImages: complete,
    failures: result.failures.length,
  };
  return result;
}

async function cli() {
  const argv = process.argv;
  const at = (f) => (argv.indexOf(f) !== -1 ? argv[argv.indexOf(f) + 1] : undefined);
  const api = at("--api");
  if (!api) {
    console.error("Usage: npm run verify:oils -- --api http://localhost:5000 [--skip-images]");
    process.exit(2);
  }
  const records = JSON.parse(fs.readFileSync(path.join(__dirname, "content.json"), "utf8"));
  const aliases = Object.fromEntries(
    String(at("--alias") || "").split(",").filter(Boolean).map((p) => p.split("=").map((s) => s.trim())),
  );
  const r = await runVerify({ api, records, checkImages: !argv.includes("--skip-images"), aliases });
  console.log(`\n=== Oils verification against ${r.api} ===`);
  for (const c of r.checks) console.log(`${c.ok ? "OK  " : "FAIL"} ${c.name.padEnd(26)} ${c.slug ? `/${c.slug}.html` : ""} sections=${c.sections ?? "-"} images=${c.images ?? "-"} ${c.notes.join("; ")}`);
  console.log("\nCategory breakdown (products listed by the public API):");
  for (const [slug, n] of Object.entries(r.breakdown)) console.log(`  ${slug}: ${n}`);
  console.log(`\nExpected oils: ${r.totals.expectedOils} | found: ${r.totals.foundOils} | complete content + 3 images: ${r.totals.completeContentAndImages}`);
  if (r.failures.length) {
    console.log(`\nFAILURES (${r.failures.length}):`);
    r.failures.forEach((f) => console.log("  - " + f));
    process.exit(1);
  }
  console.log("\nAll checks passed.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cli();
