// Values of files: "File" and "Upload without attachment" in docs/milestones/README.md#values, and MVP-B8.

/** Largest file: 25 MB. */
export const FILE_MAX_BYTES = 25 * 1024 * 1024;
/** A file that is not attached within this time is deleted. */
export const UNATTACHED_HOURS = 24;
/** Longest file name. See "Texts" in the values. */
export const FILE_NAME_MAX = 200;

/** The types of files a company may keep: PDF, JPEG, PNG and HEIC. */
export const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/heic"] as const;
export type FileType = (typeof FILE_TYPES)[number];
export const isFileType = (value: string): value is FileType => (FILE_TYPES as readonly string[]).includes(value);

/** Word documents (.docx). */
export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/**
 * The types of documents for AI (PILOT-B2): PDF, Word, text and Markdown. See "Files for documents" in
 * docs/milestones/README.md#values. They can be uploaded, but only knowledge documents take them; attachments do not.
 */
export const DOCUMENT_TYPES = ["application/pdf", DOCX, "text/plain", "text/markdown"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const isDocumentType = (value: string): value is DocumentType => (DOCUMENT_TYPES as readonly string[]).includes(value);

/**
 * The type of import files (PILOT-B9): CSV. See "Files for documents" in docs/milestones/README.md#values. Only imports
 * take it. Its text may be Windows-1252, so only zero bytes are refused at its start.
 */
export const IMPORT_TYPE = "text/csv";

/** Every type that an upload link is made for. */
export const UPLOAD_TYPES = [...new Set<string>([...FILE_TYPES, ...DOCUMENT_TYPES, IMPORT_TYPE])];

// The first bytes that each type starts with. HEIC is an ISO media file: "ftyp" at byte 4, then one of these brands.
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// A .docx is a ZIP file. One protected with a password is an OLE file instead, which the reader reports as `password`.
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HEIC_BRANDS = ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"];
const FTYP_AT = 4;
const BRAND_AT = 8;
const BRAND_LENGTH = 4;

/** The bytes of text that are read to see that it is UTF-8 without zero bytes (#210). */
const TEXT_CHECK_BYTES = 512;
/** The bytes at the start of a file that contentMatches needs: the HEIC brand ends at byte 12, text needs more. */
export const CONTENT_CHECK_BYTES = Math.max(BRAND_AT + BRAND_LENGTH, TEXT_CHECK_BYTES);

const startsWith = (bytes: Uint8Array, prefix: number[]) => prefix.every((byte, index) => bytes[index] === byte);
const text = (bytes: Uint8Array, from: number, length: number) => String.fromCharCode(...bytes.slice(from, from + length));

/**
 * Does the content start as its declared type does? Text has no first bytes of its own: its start must be UTF-8 without
 * a zero byte.
 */
export function contentMatches(type: FileType | DocumentType | typeof IMPORT_TYPE, bytes: Uint8Array): boolean {
  switch (type) {
    case IMPORT_TYPE:
      return bytes.length > 0 && !bytes.slice(0, TEXT_CHECK_BYTES).includes(0);
    case DOCX:
      return startsWith(bytes, ZIP) || startsWith(bytes, OLE);
    case "text/plain":
    case "text/markdown":
      return isText(bytes.slice(0, TEXT_CHECK_BYTES));
    case "application/pdf":
      return startsWith(bytes, PDF);
    case "image/jpeg":
      return startsWith(bytes, JPEG);
    case "image/png":
      return startsWith(bytes, PNG);
    case "image/heic":
      return text(bytes, FTYP_AT, BRAND_LENGTH) === "ftyp" && HEIC_BRANDS.includes(text(bytes, BRAND_AT, BRAND_LENGTH));
  }
}

/** Is it UTF-8 text without zero bytes? A letter cut at the end is allowed: the check reads only the start of a file. */
function isText(bytes: Uint8Array): boolean {
  if (bytes.length === 0 || bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true });
    return true;
  } catch {
    return false;
  }
}
