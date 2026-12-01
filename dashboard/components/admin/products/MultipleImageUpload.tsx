"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ArrowLeft, ArrowRight, ImagePlus, Star, X } from "lucide-react";
import type { ProductImage } from "@/types/product";

type PreviewItem = {
  id: string;
  url: string;
  file?: File;
  isExisting?: boolean;
};

type MultipleImageUploadProps = {
  existingImages?: ProductImage[];
  // files: newly added files (in display order); removedIds: existing images
  // deleted by the admin; order: the final image order — existing images by
  // key (public_id, or url for legacy images without one) and new files as
  // "new:<index>". The FIRST image is the primary one.
  onChange: (files: File[], removedIds: string[], order: string[]) => void;
  disabled?: boolean;
};

// An existing image is identified by its Cloudinary public_id, or by its URL
// when it has none (legacy images).
const imageKey = (image: ProductImage) => image.public_id || image.url;

function buildOrder(items: PreviewItem[]) {
  let newIndex = 0;
  return items.map((item) => (item.file ? `new:${newIndex++}` : item.id));
}

export default function MultipleImageUpload({
  existingImages = [],
  onChange,
  disabled = false,
}: MultipleImageUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const onChangeRef = useRef(onChange);
  const [previews, setPreviews] = useState<PreviewItem[]>([]);
  const [removedIds, setRemovedIds] = useState<string[]>([]);
  const resetKey = existingImages.map(imageKey).join("|");

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    setPreviews(
      existingImages.map((image) => ({
        id: imageKey(image),
        url: image.url,
        isExisting: true,
      })),
    );
    setRemovedIds([]);
    onChangeRef.current([], [], existingImages.map(imageKey));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);

  function notifyChange(next: PreviewItem[], nextRemoved: string[]) {
    const files = next.filter((item) => item.file).map((item) => item.file!);
    onChangeRef.current(files, nextRemoved, buildOrder(next));
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const selectedFiles = Array.from(event.target.files ?? []);

    const newPreviews = selectedFiles.map((file) => ({
      id: `${file.name}-${file.lastModified}-${Math.random()}`,
      url: URL.createObjectURL(file),
      file,
    }));

    setPreviews((current) => {
      const next = [...current, ...newPreviews];
      notifyChange(next, removedIds);
      return next;
    });

    if (inputRef.current) {
      inputRef.current.value = "";
    }
  }

  function removePreview(item: PreviewItem) {
    if (item.file && item.url.startsWith("blob:")) {
      URL.revokeObjectURL(item.url);
    }

    const nextRemoved = item.isExisting ? [...removedIds, item.id] : removedIds;
    if (item.isExisting) setRemovedIds(nextRemoved);

    setPreviews((current) => {
      const next = current.filter((preview) => preview.id !== item.id);
      notifyChange(next, nextRemoved);
      return next;
    });
  }

  function reorder(from: number, to: number) {
    setPreviews((current) => {
      if (to < 0 || to >= current.length || from === to) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      notifyChange(next, removedIds);
      return next;
    });
  }

  const tileButton =
    "rounded-full bg-[#3e2b1e]/85 p-1 text-white transition hover:bg-[#3e2b1e] disabled:opacity-40";

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium text-[var(--text-primary)]">
        Product images
      </label>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {previews.map((preview, index) => (
          <div
            key={preview.id}
            className={`relative aspect-square overflow-hidden rounded-xl border bg-[var(--surface-muted)] ${
              index === 0
                ? "border-[var(--brand-coffee-brown)] ring-2 ring-[var(--brand-coffee-brown)]/30"
                : "border-[var(--border)]"
            }`}
            data-testid="image-tile"
            data-primary={index === 0 ? "true" : "false"}
          >
            <Image
              src={preview.url}
              alt="Product preview"
              fill
              className="object-cover"
              unoptimized={preview.url.startsWith("blob:")}
            />

            {index === 0 ? (
              <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-[#3e2b1e]/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                <Star className="h-3 w-3 fill-current" aria-hidden="true" />
                Primary
              </span>
            ) : (
              <button
                type="button"
                disabled={disabled}
                onClick={() => reorder(index, 0)}
                className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-[#3e2b1e] shadow transition hover:bg-white"
                aria-label="Make primary image"
              >
                <Star className="h-3 w-3" aria-hidden="true" />
                Make primary
              </button>
            )}

            <button
              type="button"
              disabled={disabled}
              onClick={() => removePreview(preview)}
              className={`absolute right-2 top-2 ${tileButton}`}
              aria-label="Remove image"
            >
              <X className="h-3.5 w-3.5" />
            </button>

            <div className="absolute inset-x-2 bottom-2 flex justify-between">
              <button
                type="button"
                disabled={disabled || index === 0}
                onClick={() => reorder(index, index - 1)}
                className={tileButton}
                aria-label="Move image earlier"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={disabled || index === previews.length - 1}
                onClick={() => reorder(index, index + 1)}
                className={tileButton}
                aria-label="Move image later"
              >
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}

        <button
          type="button"
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          className="flex aspect-square flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text-muted)] transition hover:border-[var(--brand-coffee-brown)] hover:text-[var(--brand-coffee-brown)]"
        >
          <ImagePlus className="h-6 w-6" />
          <span className="text-xs font-medium">Add images</span>
        </button>
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        multiple
        disabled={disabled}
        onChange={handleFileChange}
        className="hidden"
      />

      <p className="text-xs text-[var(--text-muted)]">
        Upload up to 10 images. PNG, JPG, or WEBP up to 5MB each. The first
        image is the primary image shown in listings and on the product page.
      </p>
    </div>
  );
}
