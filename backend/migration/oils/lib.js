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
