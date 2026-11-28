"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import type { ProductBlock, ProductSection } from "@/types/product";
import KeyValueRows from "./KeyValueRows";

type SectionsEditorProps = {
  sections: ProductSection[];
  onChange: (sections: ProductSection[]) => void;
  disabled?: boolean;
};

const BLOCK_LABEL: Record<ProductBlock["type"], string> = {
  paragraph: "Paragraph",
  subheading: "Sub-heading",
  list: "Bullet list",
  rows: "Key / value table",
};

function newBlock(type: ProductBlock["type"]): ProductBlock {
  switch (type) {
    case "paragraph":
      return { type, text: "" };
    case "subheading":
      return { type, text: "" };
    case "list":
      return { type, items: [""] };
    default:
      return { type, rows: [{ label: "", value: "" }] };
  }
}

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

const iconButton =
  "rounded-lg p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--surface-muted)] hover:text-[var(--text-primary)] disabled:opacity-40";

// Editor for Product.sections — the ordered headings / paragraphs / lists /
// key-value tables shown in the product page's Overview tab. Sections and the
// blocks inside them can be added, edited, deleted and reordered.
export default function SectionsEditor({
  sections,
  onChange,
  disabled = false,
}: SectionsEditorProps) {
  function updateSection(index: number, patch: Partial<ProductSection>) {
    onChange(sections.map((s, i) => (i === index ? { ...s, ...patch } : s)));
  }

  function updateBlock(si: number, bi: number, block: ProductBlock) {
    updateSection(si, {
      blocks: sections[si].blocks.map((b, i) => (i === bi ? block : b)),
    });
  }

  return (
    <div className="space-y-4">
      {sections.length === 0 && (
        <p className="rounded-xl border border-dashed border-[var(--border)] px-4 py-5 text-center text-xs text-[var(--text-muted)]">
          No detailed content yet. Add a section to build the product&apos;s
          Overview tab (headings, paragraphs, lists and key/value tables).
        </p>
      )}

      {sections.map((section, si) => (
        <div
          key={si}
          className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4"
        >
          <div className="flex items-center gap-2">
            <input
              className="admin-input font-medium"
              placeholder={`Section ${si + 1} heading (e.g. Uses of Almond Oil)`}
              value={section.heading}
              disabled={disabled}
              onChange={(e) => updateSection(si, { heading: e.target.value })}
              aria-label={`Section ${si + 1} heading`}
            />
            <button type="button" className={iconButton} disabled={disabled || si === 0}
              onClick={() => onChange(move(sections, si, si - 1))} aria-label="Move section up">
              <ArrowUp className="h-4 w-4" />
            </button>
            <button type="button" className={iconButton} disabled={disabled || si === sections.length - 1}
              onClick={() => onChange(move(sections, si, si + 1))} aria-label="Move section down">
              <ArrowDown className="h-4 w-4" />
            </button>
            <button type="button" className={`${iconButton} hover:!bg-red-50 hover:!text-red-600`} disabled={disabled}
              onClick={() => onChange(sections.filter((_, i) => i !== si))} aria-label="Delete section">
              <Trash2 className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 space-y-3">
            {section.blocks.map((block, bi) => (
              <div key={bi} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3">
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {BLOCK_LABEL[block.type]}
                  </span>
                  <span className="flex items-center">
                    <button type="button" className={iconButton} disabled={disabled || bi === 0}
                      onClick={() => updateSection(si, { blocks: move(section.blocks, bi, bi - 1) })} aria-label="Move block up">
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" className={iconButton} disabled={disabled || bi === section.blocks.length - 1}
                      onClick={() => updateSection(si, { blocks: move(section.blocks, bi, bi + 1) })} aria-label="Move block down">
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" className={`${iconButton} hover:!bg-red-50 hover:!text-red-600`} disabled={disabled}
                      onClick={() => updateSection(si, { blocks: section.blocks.filter((_, i) => i !== bi) })} aria-label="Delete block">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </div>

                {block.type === "paragraph" && (
                  <textarea rows={4} className="admin-input resize-y" placeholder="Paragraph text…"
                    value={block.text} disabled={disabled}
                    onChange={(e) => updateBlock(si, bi, { ...block, text: e.target.value })} />
                )}
                {block.type === "subheading" && (
                  <input className="admin-input" placeholder="Sub-heading text…"
                    value={block.text} disabled={disabled}
                    onChange={(e) => updateBlock(si, bi, { ...block, text: e.target.value })} />
                )}
                {block.type === "list" && (
                  <textarea rows={Math.max(3, block.items.length)} className="admin-input resize-y"
                    placeholder="One bullet per line"
                    value={block.items.join("\n")} disabled={disabled}
                    onChange={(e) => updateBlock(si, bi, { ...block, items: e.target.value.split("\n") })} />
                )}
                {block.type === "rows" && (
                  <KeyValueRows rows={block.rows} disabled={disabled}
                    onChange={(rows) => updateBlock(si, bi, { ...block, rows })} />
                )}
              </div>
            ))}

            <div className="flex flex-wrap gap-2">
              {(Object.keys(BLOCK_LABEL) as ProductBlock["type"][]).map((type) => (
                <button key={type} type="button" disabled={disabled}
                  onClick={() => updateSection(si, { blocks: [...section.blocks, newBlock(type)] })}
                  className="admin-btn-secondary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-xs">
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  {BLOCK_LABEL[type]}
                </button>
              ))}
            </div>
          </div>
        </div>
      ))}

      <button type="button" disabled={disabled}
        onClick={() => onChange([...sections, { heading: "", blocks: [] }])}
        className="admin-btn-secondary inline-flex items-center gap-1.5 text-xs">
        <Plus className="h-4 w-4" aria-hidden="true" />
        Add section
      </button>
    </div>
  );
}
