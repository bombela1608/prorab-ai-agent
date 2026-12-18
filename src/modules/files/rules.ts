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

// The first bytes that each type starts with. HEIC is an ISO media file: "ftyp" at byte 4, then one of these brands.
const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const HEIC_BRANDS = ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"];
const FTYP_AT = 4;
const BRAND_AT = 8;
const BRAND_LENGTH = 4;

/** The bytes at the start of a file that contentMatches needs: the HEIC brand ends last. */
export const CONTENT_CHECK_BYTES = BRAND_AT + BRAND_LENGTH;

const startsWith = (bytes: Uint8Array, prefix: number[]) => prefix.every((byte, index) => bytes[index] === byte);
const text = (bytes: Uint8Array, from: number, length: number) => String.fromCharCode(...bytes.slice(from, from + length));

/** Does the content start as its declared type does? */
export function contentMatches(type: FileType, bytes: Uint8Array): boolean {
  switch (type) {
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
