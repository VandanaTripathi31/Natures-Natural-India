"use client";

import { Plus, Trash2 } from "lucide-react";
import type { ProductKeyValue } from "@/types/product";

type KeyValueRowsProps = {
  rows: ProductKeyValue[];
  onChange: (rows: ProductKeyValue[]) => void;
  disabled?: boolean;
  labelPlaceholder?: string;
  valuePlaceholder?: string;
  addLabel?: string;
};

// Label / value rows (specifications, "Overview" tables). Shared by the
// specifications editor and the key/value content blocks.
export default function KeyValueRows({
  rows,
  onChange,
  disabled = false,
  labelPlaceholder = "Label (e.g. Botanical Name)",
  valuePlaceholder = "Value",
  addLabel = "Add row",
}: KeyValueRowsProps) {
  function update(index: number, patch: Partial<ProductKeyValue>) {
    onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  }

  return (
    <div className="space-y-2">
      {rows.map((row, index) => (
        <div key={index} className="grid grid-cols-[1fr_1fr_auto] items-start gap-2">
          <input
            className="admin-input"
            placeholder={labelPlaceholder}
            value={row.label}
            disabled={disabled}
            onChange={(e) => update(index, { label: e.target.value })}
            aria-label={`Row ${index + 1} label`}
          />
          <input
            className="admin-input"
            placeholder={valuePlaceholder}
            value={row.value}
            disabled={disabled}
            onChange={(e) => update(index, { value: e.target.value })}
            aria-label={`Row ${index + 1} value`}
          />
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange(rows.filter((_, i) => i !== index))}
            className="rounded-lg p-2.5 text-[var(--text-muted)] transition hover:bg-red-50 hover:text-red-600"
            aria-label={`Delete row ${index + 1}`}
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange([...rows, { label: "", value: "" }])}
        className="admin-btn-secondary inline-flex items-center gap-1.5 !px-3 !py-1.5 text-xs"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        {addLabel}
      </button>
    </div>
  );
}
