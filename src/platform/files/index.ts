import { config } from "@/platform/config";
import { createFakeFileStore } from "./fake";
import { createS3FileStore, linkOrigin } from "./s3";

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
  /** A link for one upload of exactly this type. */
  uploadLink(input: { key: string; contentType: string; now: Date }): Promise<FileLink>;
  /** A link for one download. `fileName` is the name that the browser saves. */
  downloadLink(input: { key: string; fileName: string; now: Date }): Promise<FileLink>;
  /** Keeps a file that the server made, such as the PDF of an invoice. A file with the same key is replaced. */
  write(input: { key: string; content: Uint8Array; contentType: string }): Promise<void>;
  /** The content of a file. Throws FileNotFoundError if there is none. */
  read(key: string): Promise<Uint8Array>;
  /** Deletes the file. Deleting a missing file is not an error. */
  delete(key: string): Promise<void>;
}

export class FileNotFoundError extends Error {
  constructor(key: string, options?: { cause?: unknown }) {
    super(`No file has the key ${key}.`, options);
    this.name = "FileNotFoundError";
  }
}

let current: FileStore | undefined;

/** The origin of upload and download links that is not our own address, or null if links stay on it. */
export function fileLinkOrigin(): string | null {
  const settings = config();
  if (settings.FILES_ADAPTER !== "s3") return null;
  return linkOrigin({ bucket: settings.FILES_BUCKET!, region: settings.FILES_REGION!, endpoint: settings.FILES_ENDPOINT, forcePathStyle: settings.FILES_FORCE_PATH_STYLE });
}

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
