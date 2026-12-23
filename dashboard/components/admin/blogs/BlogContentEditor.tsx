"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bold, Code2, Eye, Heading1, Heading2, Heading3, Image as ImageIcon, Italic,
  Link2, List, ListOrdered, Loader2, Pilcrow, Table2, Type,
} from "lucide-react";
import toast from "react-hot-toast";
import { blogService } from "@/services/blogService";

type Mode = "visual" | "html" | "preview";

type BlogContentEditorProps = {
  value: string;
  onChange: (html: string) => void;
  disabled?: boolean;
};

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Rendered inside a sandboxed iframe (scripts disabled), styled close to how
// the public blog page presents an article.
const PREVIEW_CSS = `
  body{margin:0;padding:16px;font:16px/1.7 system-ui,sans-serif;color:#2d2a26;overflow-wrap:anywhere}
  h1{font-size:1.9em;margin:1em 0 .5em}h2{font-size:1.5em;margin:1em 0 .5em}h3{font-size:1.25em;margin:1em 0 .5em}
  img{max-width:100%;height:auto}a{color:#1a7a5a}
  table{border-collapse:collapse;max-width:100%}td,th{border:1px solid #ccc;padding:6px 8px}
  ul,ol{padding-left:1.5em}blockquote{border-left:3px solid #ccc;margin:1em 0;padding-left:1em;color:#555}
`;

const TABLE_HTML =
  '<table border="1" cellpadding="6" style="border-collapse:collapse;width:100%"><tbody>' +
  "<tr><th>Heading</th><th>Heading</th></tr><tr><td>Cell</td><td>Cell</td></tr></tbody></table><p><br></p>";

function ToolButton({
  label, onClick, disabled, children,
}: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      // keep the editor selection while the toolbar is used
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--surface-muted)] disabled:opacity-40"
    >
      {children}
    </button>
  );
}

export default function BlogContentEditor({ value, onChange, disabled = false }: BlogContentEditorProps) {
  const [mode, setMode] = useState<Mode>("visual");
  const [uploading, setUploading] = useState(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Latest HTML the visual surface emitted, so a re-render with the same value
  // never rewrites the surface (which would reset the caret).
  const emitted = useRef<string | null>(null);

  // Load HTML into the visual surface when switching to it or when a different
  // post is loaded. Nothing is read back from the surface until the admin
  // actually types or uses the toolbar, so opening and saving a post without
  // editing never lets the browser re-serialise its markup.
  useEffect(() => {
    if (mode !== "visual" || !surfaceRef.current) return;
    if (emitted.current === value) return;
    surfaceRef.current.innerHTML = value;
    emitted.current = value;
  }, [mode, value]);

  function emitFromSurface() {
    if (!surfaceRef.current) return;
    const html = surfaceRef.current.innerHTML;
    emitted.current = html;
    onChange(html);
  }

  function exec(command: string, arg?: string) {
    if (disabled) return;
    surfaceRef.current?.focus();
    document.execCommand(command, false, arg);
    emitFromSurface();
  }

  function addLink() {
    const url = window.prompt("Link URL (https://…)");
    if (!url) return;
    if (!/^(https?:\/\/|mailto:|tel:|\/)/i.test(url.trim())) {
      toast.error("Link must start with https://, http://, mailto: or tel:");
      return;
    }
    exec("createLink", url.trim());
  }

  async function onPickImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) return void toast.error("Choose an image file");
    if (file.size > MAX_IMAGE_BYTES) return void toast.error("Image must be 5 MB or smaller");

    setUploading(true);
    try {
      const { image } = await blogService.uploadContentImage(file);
      const alt = (window.prompt("Describe the image (alt text)") ?? "").replace(/"/g, "&quot;");
      const tag = `<img src="${image.url}" alt="${alt}" loading="lazy" referrerpolicy="no-referrer">`;
      if (mode === "visual") {
        exec("insertHTML", tag);
      } else {
        onChange(`${value}\n<p>${tag}</p>`);
      }
      toast.success("Image added");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Image upload failed");
    } finally {
      setUploading(false);
    }
  }

  const tab = (id: Mode, label: string, Icon: React.ElementType) => (
    <button
      key={id}
      type="button"
      onClick={() => setMode(id)}
      className={[
        "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition",
        mode === id
          ? "bg-[var(--brand-leaf)] text-white"
          : "text-[var(--text-secondary)] hover:bg-[var(--surface-muted)]",
      ].join(" ")}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </button>
  );

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-strong)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)] px-2 py-1.5">
        <div className="flex flex-wrap items-center gap-0.5">
          {mode === "visual" && (
            <>
              <ToolButton label="Heading 1" disabled={disabled} onClick={() => exec("formatBlock", "H1")}><Heading1 className="h-4 w-4" /></ToolButton>
              <ToolButton label="Heading 2" disabled={disabled} onClick={() => exec("formatBlock", "H2")}><Heading2 className="h-4 w-4" /></ToolButton>
              <ToolButton label="Heading 3" disabled={disabled} onClick={() => exec("formatBlock", "H3")}><Heading3 className="h-4 w-4" /></ToolButton>
              <ToolButton label="Paragraph" disabled={disabled} onClick={() => exec("formatBlock", "P")}><Pilcrow className="h-4 w-4" /></ToolButton>
              <span className="mx-1 h-5 w-px bg-[var(--border-strong)]" aria-hidden="true" />
              <ToolButton label="Bold" disabled={disabled} onClick={() => exec("bold")}><Bold className="h-4 w-4" /></ToolButton>
              <ToolButton label="Italic" disabled={disabled} onClick={() => exec("italic")}><Italic className="h-4 w-4" /></ToolButton>
              <ToolButton label="Bulleted list" disabled={disabled} onClick={() => exec("insertUnorderedList")}><List className="h-4 w-4" /></ToolButton>
              <ToolButton label="Numbered list" disabled={disabled} onClick={() => exec("insertOrderedList")}><ListOrdered className="h-4 w-4" /></ToolButton>
              <span className="mx-1 h-5 w-px bg-[var(--border-strong)]" aria-hidden="true" />
              <ToolButton label="Insert link" disabled={disabled} onClick={addLink}><Link2 className="h-4 w-4" /></ToolButton>
              <ToolButton label="Insert table" disabled={disabled} onClick={() => exec("insertHTML", TABLE_HTML)}><Table2 className="h-4 w-4" /></ToolButton>
            </>
          )}
          {mode !== "preview" && (
            <ToolButton label="Insert image" disabled={disabled || uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImageIcon className="h-4 w-4" />}
            </ToolButton>
          )}
        </div>
        <div className="flex items-center gap-1">
          {tab("visual", "Visual", Type)}
          {tab("html", "HTML", Code2)}
          {tab("preview", "Preview", Eye)}
        </div>
      </div>

      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onPickImage} />

      {mode === "visual" && (
        <div
          ref={surfaceRef}
          contentEditable={!disabled}
          suppressContentEditableWarning
          onInput={emitFromSurface}
          className="blog-editor-surface max-h-[420px] min-h-[260px] overflow-auto bg-[var(--surface)] p-4 text-sm leading-7 text-[var(--text-primary)] focus:outline-none [&_a]:text-[var(--brand-leaf)] [&_a]:underline [&_h1]:my-3 [&_h1]:text-2xl [&_h1]:font-bold [&_h2]:my-3 [&_h2]:text-xl [&_h2]:font-bold [&_h3]:my-2 [&_h3]:text-lg [&_h3]:font-semibold [&_img]:h-auto [&_img]:max-w-full [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_table]:max-w-full [&_td]:border [&_td]:border-[var(--border-strong)] [&_td]:p-1.5 [&_th]:border [&_th]:border-[var(--border-strong)] [&_th]:p-1.5 [&_ul]:list-disc [&_ul]:pl-6"
        />
      )}

      {mode === "html" && (
        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          spellCheck={false}
          className="block max-h-[420px] min-h-[260px] w-full resize-y bg-[var(--surface)] p-4 font-mono text-xs leading-6 text-[var(--text-primary)] focus:outline-none"
          aria-label="Blog HTML source"
        />
      )}

      {mode === "preview" && (
        <iframe
          title="Blog preview"
          sandbox=""
          srcDoc={`<!doctype html><meta charset="utf-8"><style>${PREVIEW_CSS}</style>${value}`}
          className="block h-[420px] w-full bg-white"
        />
      )}

      <p className="border-t border-[var(--border)] bg-[var(--surface-muted)] px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
        Existing posts keep their formatting exactly as stored until you change the text. Use the HTML tab for full control.
        Unsafe markup (scripts, event handlers) is removed when you save.
      </p>
    </div>
  );
}
