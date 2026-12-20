"use client";

import { Upload } from "lucide-react";
import { useId, useRef, useState, type DragEvent } from "react";
import { cn } from "./cn";
import { t } from "./messages";

/** What the page answers for one file: done, or the text of the problem. */
export type UploadResult = { ok: true } | { ok: false; message: string };

export interface FileUploadProps {
  label: string;
  /** Types the picker offers, such as `image/jpeg,image/png`. A phone also offers its camera for images. */
  accept: string;
  /** Types a file may have, when `accept` also lists endings such as `.md`. Without it, the types of `accept`. */
  types?: readonly string[];
  /** The type of a file, for a page that knows types by ending. Without it, the type the browser gives. */
  typeOf?: (file: File) => string;
  /** Largest file in bytes. A larger one is refused before it is sent. */
  maxSize: number;
  /** Sends one file: asks for the link, uploads, and attaches it, which checks it. Use useRunChange inside. */
  upload: (file: File, report: (stage: "uploading" | "scanning") => void) => Promise<UploadResult>;
  hint?: string;
}

const MEGABYTE = 1024 * 1024;

/**
 * Drag, choose or take a photo; shows upload and check, and a refused file with its reason. One file at a time.
 * See docs/ui/components.md#fileupload.
 */
export function FileUpload({ label, accept, types, typeOf = (file) => file.type, maxSize, upload, hint }: FileUploadProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ stage: "idle" | "uploading" | "scanning" | "refused" | "done"; name?: string; message?: string }>({ stage: "idle" });
  const [over, setOver] = useState(false);
  const busy = state.stage === "uploading" || state.stage === "scanning";

  const send = async (file: File | undefined) => {
    if (!file || busy) return;
    const allowed = types ?? accept.split(",").map((type) => type.trim());
    if (!allowed.includes(typeOf(file))) return setState({ stage: "refused", name: file.name, message: t("files.wrongType") });
    if (file.size > maxSize) return setState({ stage: "refused", name: file.name, message: t("files.tooLarge", { megabytes: Math.floor(maxSize / MEGABYTE) }) });
    setState({ stage: "uploading", name: file.name });
    const result = await upload(file, (stage) => setState({ stage, name: file.name }));
    setState(result.ok ? { stage: "done", name: file.name } : { stage: "refused", name: file.name, message: result.message });
    if (input.current) input.current.value = "";
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    void send(event.dataTransfer.files[0]);
  };

  return (
    <div className="flex flex-col gap-2">
      <label
        htmlFor={id}
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          "flex min-h-control-touch cursor-pointer items-center justify-center gap-2 rounded-control border-2 border-dashed p-4 text-base font-medium text-text focus-within:outline-2 focus-within:outline-brand",
          over ? "border-brand bg-surface-muted" : "border-border-input bg-surface",
          busy && "cursor-wait opacity-70",
        )}
      >
        <Upload aria-hidden size={20} />
        {label}
        <input id={id} ref={input} type="file" accept={accept} disabled={busy} className="sr-only" onChange={(event) => void send(event.target.files?.[0])} />
      </label>
      {hint && <p className="text-sm text-text-muted">{hint}</p>}
      <p role="status" className={cn("text-sm", state.stage === "refused" ? "text-danger" : "text-text-muted")}>
        {state.stage === "uploading" && t("files.uploading", { name: state.name ?? "" })}
        {state.stage === "scanning" && t("files.scanning", { name: state.name ?? "" })}
        {state.stage === "done" && t("files.added", { name: state.name ?? "" })}
        {state.stage === "refused" && t("files.refused", { name: state.name ?? "", reason: state.message ?? "" })}
      </p>
    </div>
  );
}
