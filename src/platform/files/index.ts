import { config } from "@/platform/config";
import { createFakeFileStore } from "./fake";
import { createS3FileStore } from "./s3";

/** How long a download link works. See "Download link" in docs/milestones/README.md#values. */
export const DOWNLOAD_LINK_MINUTES = 5;

// How long an upload link works. A person picks the file before the link is made, so a few minutes are enough.
export const UPLOAD_LINK_MINUTES = 15;

/** A link that the browser uses directly, without our server in between. */
export interface FileLink {
  url: string;
  method: "GET" | "PUT";
  /** Headers that the browser must send with the request. */
  headers: Record<string, string>;
  expiresAt: Date;
}

/**
 * Keeps the content of files. The database keeps only their description in `file_object`.
 * Keys are made by the caller and contain the company, so one company never reaches the files of another.
 */
export interface FileStore {
  /**
   * A link for one upload of exactly this type and size in bytes. Both are part of the signature, so the file store
   * refuses other content. A browser sends the size by itself, as the length of the body.
   */
  uploadLink(input: { key: string; contentType: string; size: number; now: Date }): Promise<FileLink>;
  /** A link for one download. `fileName` is the name that the browser saves. */
  downloadLink(input: { key: string; fileName: string; now: Date }): Promise<FileLink>;
  /** Keeps a file that the server made, such as the PDF of an invoice. A file with the same key is replaced. */
  write(input: { key: string; content: Uint8Array; contentType: string }): Promise<void>;
  /** The content of a file. Throws FileNotFoundError if there is none. */
  read(key: string): Promise<Uint8Array>;
  /** The size of a file in bytes, without reading it. Throws FileNotFoundError if there is none. */
  size(key: string): Promise<number>;
  /** The first `length` bytes of a file, or all of a shorter one. Throws FileNotFoundError if there is none. */
  readStart(key: string, length: number): Promise<Uint8Array>;
  /**
   * Copies a file to another key, inside the store. A later upload to the old key does not change the copy. Throws
   * FileNotFoundError if there is no file at `from`.
   */
  copy(input: { from: string; to: string }): Promise<void>;
  /** Deletes the file. Deleting a missing file is not an error. */
  delete(key: string): Promise<void>;
  /**
   * Deletes every file whose key starts with `<folder>/`, such as all files of a company, and returns how many.
   * A key that only starts with the same letters, such as `<folder>-2/a`, stays. Throws on an empty folder: a defect.
   */
  deleteFolder(folder: string): Promise<number>;
  /** True if no file's key starts with `<folder>/`. Throws on an empty folder, as deleteFolder. Cost: one list of one key. */
  folderEmpty(folder: string): Promise<boolean>;
}

/** The start of every key in the folder. Refuses an empty name, which would mean every file. */
export function folderPrefix(folder: string): string {
  if (!folder || folder.includes("/")) throw new Error(`A folder is one non-empty part of a key, not "${folder}".`);
  return `${folder}/`;
}

export class FileNotFoundError extends Error {
  constructor(key: string, options?: { cause?: unknown }) {
    super(`No file has the key ${key}.`, options);
    this.name = "FileNotFoundError";
  }
}

let current: FileStore | undefined;

/** Returns the file store that FILES_ADAPTER selects. */
export function fileStore(): FileStore {
  if (!current) {
    const settings = config();
    current =
      settings.FILES_ADAPTER === "s3"
        ? createS3FileStore({
            bucket: settings.FILES_BUCKET!,
            region: settings.FILES_REGION!,
            endpoint: settings.FILES_ENDPOINT,
            accessKeyId: settings.FILES_ACCESS_KEY_ID,
            secretAccessKey: settings.FILES_SECRET_ACCESS_KEY,
            forcePathStyle: settings.FILES_FORCE_PATH_STYLE,
          })
        : createFakeFileStore();
  }
  return current;
}
