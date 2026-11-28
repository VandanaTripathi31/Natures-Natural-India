// Parsing / validation / ordering helpers for the admin product form fields
// that don't fit a plain text input: structured page sections, the
// specification rows, and image order. Used by validateProduct.js (HTTP
// layer) and productController.js.
//
// Every helper returns { value } on success or { error } with a message
// safe to show to the admin. "undefined" input always means "field not sent —
// leave the stored value untouched".

const BLOCK_TYPES = ["paragraph", "subheading", "list", "rows"];

const LIMITS = {
  sections: 40,
  blocksPerSection: 80,
  heading: 200,
  text: 8000,
  listItems: 80,
  listItem: 1000,
  rows: 60,
  rowLabel: 120,
  rowValue: 1000,
  specifications: 60,
};

function parseJson(raw, fieldName) {
  if (typeof raw !== "string") return { value: raw };
  const trimmed = raw.trim();
  if (!trimmed) return { value: [] };
  try {
    return { value: JSON.parse(trimmed) };
  } catch {
    return { error: `${fieldName} is not valid JSON` };
  }
}

const str = (v) => (typeof v === "string" ? v.trim() : "");

// sections: [{ heading, blocks: [{ type, text | items | rows }] }]
// Empty text / items / rows are dropped (never stored as empty blocks).
export function sanitizeSections(raw) {
  if (raw === undefined) return { value: undefined };
  const parsed = parseJson(raw, "Sections");
  if (parsed.error) return parsed;
  if (!Array.isArray(parsed.value)) {
    return { error: "Sections must be a list" };
  }
  if (parsed.value.length > LIMITS.sections) {
    return { error: `A product can have at most ${LIMITS.sections} sections` };
  }

  const sections = [];
  for (const [si, section] of parsed.value.entries()) {
    const label = `Section ${si + 1}`;
    if (!section || typeof section !== "object") {
      return { error: `${label} is invalid` };
    }
    const heading = str(section.heading);
    if (heading.length > LIMITS.heading) {
      return { error: `${label}: heading cannot exceed ${LIMITS.heading} characters` };
    }
    const rawBlocks = Array.isArray(section.blocks) ? section.blocks : [];
    if (rawBlocks.length > LIMITS.blocksPerSection) {
      return { error: `${label}: too many content blocks` };
    }

    const blocks = [];
    for (const block of rawBlocks) {
      if (!block || !BLOCK_TYPES.includes(block.type)) {
        return { error: `${label}: unknown content block type` };
      }
      if (block.type === "paragraph" || block.type === "subheading") {
        const text = str(block.text);
        if (text.length > LIMITS.text) {
          return { error: `${label}: text cannot exceed ${LIMITS.text} characters` };
        }
        if (text) blocks.push({ type: block.type, text });
      } else if (block.type === "list") {
        const items = (Array.isArray(block.items) ? block.items : [])
          .map(str)
          .filter(Boolean);
        if (
          items.length > LIMITS.listItems ||
          items.some((i) => i.length > LIMITS.listItem)
        ) {
          return { error: `${label}: a list is too long` };
        }
        if (items.length) blocks.push({ type: "list", items });
      } else {
        const rows = (Array.isArray(block.rows) ? block.rows : [])
          .map((r) => ({ label: str(r?.label), value: str(r?.value) }))
          .filter((r) => r.label || r.value);
        if (rows.some((r) => !r.label || !r.value)) {
          return { error: `${label}: every key/value row needs both a label and a value` };
        }
        if (
          rows.length > LIMITS.rows ||
          rows.some((r) => r.label.length > LIMITS.rowLabel || r.value.length > LIMITS.rowValue)
        ) {
          return { error: `${label}: a key/value block is too long` };
        }
        if (rows.length) blocks.push({ type: "rows", rows });
      }
    }
    // A section with neither heading nor content is dropped.
    if (heading || blocks.length) sections.push({ heading, blocks });
  }
  return { value: sections };
}

// specifications: [{ label, value }]
export function sanitizeSpecifications(raw) {
  if (raw === undefined) return { value: undefined };
  const parsed = parseJson(raw, "Specifications");
  if (parsed.error) return parsed;
  if (!Array.isArray(parsed.value)) {
    return { error: "Specifications must be a list" };
  }
  const rows = parsed.value
    .map((r) => ({ label: str(r?.label), value: str(r?.value) }))
    .filter((r) => r.label || r.value);
  if (rows.some((r) => !r.label || !r.value)) {
    return { error: "Every specification needs both a label and a value" };
  }
  if (
    rows.length > LIMITS.specifications ||
    rows.some((r) => r.label.length > LIMITS.rowLabel || r.value.length > LIMITS.rowValue)
  ) {
    return { error: "Specifications are too long" };
  }
  return { value: rows };
}

// imageOrder: ["<public_id or url of an existing image>", "new:0", ...]
export function sanitizeImageOrder(raw) {
  if (raw === undefined) return { value: undefined };
  const parsed = parseJson(raw, "Image order");
  if (parsed.error) return parsed;
  if (!Array.isArray(parsed.value) || parsed.value.length > 40) {
    return { error: "Image order is invalid" };
  }
  return { value: parsed.value.map((v) => String(v)) };
}

export const imageKey = (image) => image?.public_id || image?.url || "";

// Applies the admin's chosen order. `existing` = images that survived
// removal; `uploaded` = images uploaded in this request, in file order.
// Anything not mentioned in `order` keeps its relative position at the end,
// so a missing/partial order can never lose an image.
export function applyImageOrder(existing, uploaded, order) {
  const all = [...existing, ...uploaded];
  if (!order?.length) return all;
  const byKey = new Map();
  existing.forEach((img) => byKey.set(imageKey(img), img));
  uploaded.forEach((img, i) => byKey.set(`new:${i}`, img));
  const out = [];
  const used = new Set();
  for (const key of order) {
    const img = byKey.get(key);
    if (img && !used.has(key)) {
      out.push(img);
      used.add(key);
    }
  }
  for (const [key, img] of byKey) if (!used.has(key)) out.push(img);
  return out;
}

export const TEXT_FIELD_LIMITS = {
  productCode: 120,
  overview: 20000,
  blendsWith: 5000,
  history: 20000,
  storage: 5000,
  precautions: 10000,
  faqs: 30000,
};
