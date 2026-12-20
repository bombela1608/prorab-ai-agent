import type { Audience, KnowledgeRowFragment, KnowledgeVersionStatus } from "@/generated/graphql/staff";
import { hasMessage, t, type MessageKey } from "@/ui/messages";

// The rules of the knowledge page (PILOT-F3) that the page and its parts share.

/**
 * Files a document may be: PDF, Word, text and Markdown. See "Files for documents" below the values in
 * docs/milestones/README.md and PILOT-B2.
 */
export const KNOWLEDGE_TYPES = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain", "text/markdown"];
/**
 * The type of each document file by its ending. Some systems give no type for a Markdown or text file, and the page
 * then takes it from the ending, so a valid file is not refused.
 */
export const KNOWLEDGE_ENDINGS: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".markdown": "text/markdown",
};

/** What the picker offers: the types, and the endings for systems that know no type for them. */
export const KNOWLEDGE_ACCEPT = [...KNOWLEDGE_TYPES, ...Object.keys(KNOWLEDGE_ENDINGS)].join(",");

/** The type of a chosen file: the one the browser gives, else the one of its ending, else empty. */
export function documentType(file: { name: string; type: string }): string {
  if (file.type) return file.type;
  const dot = file.name.lastIndexOf(".");
  return dot >= 0 ? (KNOWLEDGE_ENDINGS[file.name.slice(dot).toLowerCase()] ?? "") : "";
}

/** Largest file: 25 MB, as "File" in the values. */
export const KNOWLEDGE_MAX_BYTES = 25 * 1024 * 1024;
/** How often the page loads the list again while a file is being read. Reading a page of text takes seconds. */
export const READING_REFRESH_MS = 3000;

export type KnowledgeRow = KnowledgeRowFragment;

/** What the page shows for a status: being read, ready, failed or withdrawn. */
export type RowState = "reading" | "ready" | "review" | "failed" | "withdrawn" | "none";

export function rowState(status: KnowledgeVersionStatus | null | undefined): RowState {
  switch (status) {
    case "UPLOADED":
    case "PROCESSING":
      return "reading";
    case "PUBLISHED":
      return "ready";
    case "IN_REVIEW":
      return "review";
    case "FAILED":
      return "failed";
    case "ARCHIVED":
      return "withdrawn";
    default:
      return "none";
  }
}

/** True while any document is being read, so the page asks again until each one is ready or failed. */
export const anyReading = (rows: readonly KnowledgeRow[]) => rows.some((row) => rowState(row.current?.status) === "reading");

/**
 * How to fix a file that failed, by the error code of PILOT-B2. An unknown code gets the general text, so a new code
 * of the server never shows its internal name.
 */
export function fixText(error: string | null | undefined): string {
  const key = `knowledge.errors.${error ?? ""}`;
  return hasMessage(key) ? t(key as MessageKey) : t("knowledge.errors.unknown");
}

/** The title of a new document: the file name without its type, such as "Price list 2026" of "Price list 2026.pdf". */
export function titleOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  return (dot > 0 ? fileName.slice(0, dot) : fileName).trim() || fileName;
}

export const audienceLabel = (audience: Audience) => (audience === "STAFF" ? t("knowledge.audience.STAFF") : t("knowledge.audience.CUSTOMER"));

/** A match of the test search as a share in percent, such as 91 of 0.91. */
export const matchPercent = (score: number) => Math.round(Math.min(Math.max(score, 0), 1) * 100);
