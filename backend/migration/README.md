# Magento (MySQL) → MongoDB migration

Migrates the live **Magento 1.x** catalog (`naturesn_natures`) into the new
MongoDB store, reusing the app's real Mongoose models so imported data obeys
the exact same schema/validation as the running site.

## What it migrates

| Magento source | → MongoDB collection |
| --- | --- |
| `catalog_category_entity` + EAV (`_varchar/_text/_int`) | `categories` |
| `catalog_product_entity` + EAV (`_varchar/_text/_int/_decimal`) | `products` |
| `catalog_category_product` | `products.category` (FK → ObjectId) |
| `catalog_product_entity_media_gallery(_value)` | `products.images[]` |

> Scope note: the provided dump contains **only the catalog**. CMS pages,
> blog and enquiries are not present, so they are out of scope here.

## Field mapping (Magento attribute_code → Mongo field)

**Product:** `name`→name · `url_key`→slug · `description`→description ·
`botanical_name`→botanicalName · `origin/country_of_origin`→origin ·
`extraction_method`→extractionMethod · `benefits`→benefits[] · `uses`→uses[] ·
`meta_title`→metaTitle · `meta_description`→metaDescription ·
`meta_keyword`→metaKeywords · `status`(1/2)→isActive · media gallery→images[].

**Category:** `name`→name · `url_key`→slug · `description`→description ·
`meta_*`→meta* · `is_active`→isActive · `image`→image.

Standard codes are fixed; the custom ones (botanical/origin/extraction/
benefits/uses) are best-guess candidate lists in `lib/transform.js`. Run the
discover step first and adjust them if any field comes through empty.

## Transformations & rules

- EAV decoded by joining `eav_attribute` at runtime (no hardcoded IDs).
- Store scope: store-view values override the default (0) scope.
- HTML stripped for plain-text/length-limited fields; meta fields truncated
  to the schema maxlengths (title 70 / desc 160 / keywords 255).
- `benefits`/`uses` split from HTML lists / newlines into `String[]`.
- Integer FK `category_id` → resolved to the migrated Category `_id`.
- **Idempotent & duplicate-proof:** every record is upserted by `legacyId`
  (the Magento `entity_id`), so re-running never creates duplicates.
- Root (1) and Default (2) categories are skipped.

## Setup

```bash
cd backend
npm install                     # pulls in mysql2
cp migration/.env.example migration/.env   # then fill in the values
```

`migration/.env` (git-ignored) — MySQL + MongoDB creds come from here only,
nothing is hardcoded. Enable **cPanel → Remote MySQL** and whitelist the IP
you run this from (or run it via an SSH tunnel to the cPanel host).

## Run order

```bash
npm run migrate:discover   # 1. list real attribute codes + source counts
npm run migrate:dry        # 2. dry run — reads everything, writes nothing
npm run migrate            # 3. live migration (upsert by legacyId)
npm run migrate:validate   # 4. compare source/dest counts + integrity checks
```

Images: `IMAGE_MODE=reference` (default) keeps the existing Magento image
URLs; set `IMAGE_MODE=cloudinary` (+ Cloudinary creds) to re-host copies.

## Re-hosting already-migrated images (legacy host 403)

The legacy Magento host now returns 403 for its media URLs, so any
Product/Category image still stored in `reference` mode shows the site's
fallback image. `rehost-product-images.js` moves those images to
Cloudinary in place (idempotent — Cloudinary URLs are skipped).

The product media export now lives in the repo at
`frontend/public/images/product/`, mirroring the Magento layout
(`b/l/blueberry_butter_1.jpg`), so it can be passed straight to
`--local-images`:

```bash
cd backend

# 0. inventory the folder — needs no Cloudinary/Mongo credentials
node migration/rehost-product-images.js --audit-local \
  --local-images ../frontend/public/images/product

# 1. dry run: report every image that would move, write nothing
node migration/rehost-product-images.js \
  --local-images ../frontend/public/images/product

# 2. apply: upload to Cloudinary + update MongoDB
node migration/rehost-product-images.js --commit \
  --local-images ../frontend/public/images/product
```

Mapping is by **basename**: the legacy URL
`.../media/catalog/product/b/l/blueberry_butter_1.jpg` resolves to the local
`b/l/blueberry_butter_1.jpg` and uploads with the deterministic
`public_id` `blueberry_butter_1` under `natures-national/products`. The
current export has 3,293 uploadable originals and zero duplicate basenames,
so every product maps unambiguously.

Magento's `cache/` and `watermark/` directories are skipped deliberately:
`cache/` holds pre-resized, watermarked derivatives that reuse the exact
basename of the original (2,178 collide), so indexing them would upload a
small watermarked variant in place of the real product photo.

Idempotency comes from two layers: images already on Cloudinary are skipped
outright (`skipped_already_hosted`), and uploads use a fixed `public_id`
with `overwrite: false`, so a re-run never creates a duplicate asset.

A JSON backup of every image field is written to `migration/backups/`
before the first write; failures leave the stored value untouched, so the
script can simply be re-run.

Requires `CLOUDINARY_*` (or `CLOUDINARY_URL`) and `MONGO_URI` in
`backend/.env` — never commit that file.

## Aligning category/product slugs with the live site

`align-slugs.js` (see `data/sitemap-slugs.js` for the authoritative
mapping) renames MongoDB slugs to the live site's URLs, e.g.
`essential-oils` → `pure-and-natural-essential-oils`. Old slugs are kept
in `previousSlugs`, which the public API matches and the frontend 301s to
the canonical URL:

```bash
npm run migrate:slugs:dry    # show every rename, write nothing
npm run migrate:slugs        # apply (backup written first)
```

## Rollback

```bash
npm run migrate:rollback            # shows what would be deleted
npm run migrate:rollback -- --confirm   # deletes ONLY legacyId records
```

Because imported docs carry `legacyId`, rollback removes exactly what the
migration added and leaves anything created by hand untouched.

## Logs

Every run writes a timestamped log to `migration/logs/` (git-ignored).

## Oils content import (Essential / Carrier oils)

`migration/oils/` imports the client-supplied oil pages (Google Sheet → linked
Google Docs → `content.json`) and images (the two RAR archives) as ordinary
**Product** records under the existing `organic-essential-oil` and
`organic-carrier-oil` categories. Imported products are fully manageable in
the admin panel afterwards (Detailed content editor, image order/primary).
`oils/IMPORT-REPORT.md` lists exactly what is (and is not) importable.

```powershell
cd backend
# 1. DRY RUN — reads only; prints the database it connected to. Nothing is written or uploaded.
npm run import:oils:dry -- --images-dir "C:\oil-images"
# 2. APPLY — needs --images-dir AND --confirm-db <the database name printed in step 1>.
#    Backs up the products + categories collections first (migration/backups/).
npm run import:oils -- --images-dir "C:\oil-images" --confirm-db <database name>
# 3. VERIFY through the public API (same endpoints as the website)
npm run verify:oils -- --api http://localhost:5000
```
`--images-dir` is the folder containing `Organic Essential Oils\` and
`Organic Carrier Oils\` (both RARs extracted into it).

Options: `--fill-empty` (add the client content to EXISTING products only where
their fields are empty), `--move-existing` (move the EXISTING products the Sheet's
oils match into the Sheet's category when they sit in another one; changes only
the category, old addresses redirect), `--replace-legacy-images` (for those existing
products, replace images that ALL still point to the old blocked shop address with
the client's 3 photos; working images are never touched; originals stay in the
backup), `--force-similar a,b` (create slugs that were flagged
as possible duplicates), `--map-existing almond-oil=organic-sweet-almond-oil`
(treat a Sheet oil as an existing product instead of creating a duplicate).

Safety: never deletes, never touches categories, never overwrites an existing
product (conflicts are listed), refuses `--commit` without `--images-dir`,
without `--confirm-db` matching the connected database, or when the report
has PROBLEMS; re-runs are idempotent; a product edited in the admin panel after
import is protected from re-imports. Rows with no content document (Cade Oil,
the Ayurvedic / Liquid Herbal tabs) and image folders with no Sheet row
(Agarwood Oil) are reported as pending and never imported.
`parse-docs.py` regenerates `content.json` from the exported Google Docs HTML.
Tests: `npm test`.
