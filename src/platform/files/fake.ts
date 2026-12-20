import { DOWNLOAD_LINK_MINUTES, FileNotFoundError, folderPrefix, UPLOAD_LINK_MINUTES, type FileStore } from "./index";

// Links of the fake start with this address. Only `fetch` of the fake store answers them.
const FAKE_ADDRESS = "https://files.fake.invalid/";

export interface FakeFileStore extends FileStore {
  /** Answers the links of this store, as the S3 service answers its links. */
  fetch(url: string, init?: { method?: string; body?: Uint8Array; headers?: Record<string, string>; now?: Date }): Promise<Response>;
}

/** File store in memory, for tests. */
export function createFakeFileStore(): FakeFileStore {
  const files = new Map<string, { content: Uint8Array; contentType: string }>();
  const links = new Map<string, { key: string; method: "GET" | "PUT"; contentType?: string; size?: number; expiresAt: Date }>();
  let counter = 0;

  const link = (key: string, method: "GET" | "PUT", minutes: number, now: Date, upload: { contentType?: string; size?: number } = {}) => {
    counter += 1;
    const url = `${FAKE_ADDRESS}${counter}`;
    const expiresAt = new Date(now.getTime() + minutes * 60 * 1000);
    links.set(url, { key, method, ...upload, expiresAt });
    return { url, expiresAt };
  };

  const stored = (key: string) => {
    const file = files.get(key);
    if (!file) throw new FileNotFoundError(key);
    return file;
  };

  return {
    async uploadLink({ key, contentType, size, now }) {
      const { url, expiresAt } = link(key, "PUT", UPLOAD_LINK_MINUTES, now, { contentType, size });
      return { url, method: "PUT", headers: { "Content-Type": contentType }, expiresAt };
    },

    async downloadLink({ key, now }) {
      const { url, expiresAt } = link(key, "GET", DOWNLOAD_LINK_MINUTES, now);
      return { url, method: "GET", headers: {}, expiresAt };
    },

    async write({ key, content, contentType }) {
      files.set(key, { content: content.slice(), contentType });
    },

    async read(key) {
      return stored(key).content;
    },

    async size(key) {
      return stored(key).content.length;
    },

    async readStart(key, length) {
      return stored(key).content.slice(0, length);
    },

    async copy({ from, to }) {
      const file = files.get(from);
      if (!file) throw new FileNotFoundError(from);
      files.set(to, { content: file.content.slice(), contentType: file.contentType });
    },

    async delete(key) {
      files.delete(key);
    },

    async deleteFolder(folder) {
      const prefix = folderPrefix(folder);
      const keys = [...files.keys()].filter((key) => key.startsWith(prefix));
      for (const key of keys) files.delete(key);
      return keys.length;
    },

    async folderEmpty(folder) {
      const prefix = folderPrefix(folder);
      return ![...files.keys()].some((key) => key.startsWith(prefix));
    },

    async fetch(url, init = {}) {
      const found = links.get(url);
      const method = init.method ?? "GET";
      if (!found || found.method !== method || found.expiresAt <= (init.now ?? new Date())) {
        return new Response(null, { status: 403 });
      }
      if (method === "PUT") {
        // As S3 with a signed type and length: a body of another type or size does not match the signature.
        if (init.headers?.["Content-Type"] !== found.contentType || (init.body?.length ?? 0) !== found.size) return new Response(null, { status: 403 });
        files.set(found.key, { content: init.body ?? new Uint8Array(), contentType: found.contentType! });
        return new Response(null, { status: 200 });
      }
      const file = files.get(found.key);
      if (!file) return new Response(null, { status: 404 });
      return new Response(file.content.slice(), { status: 200, headers: { "Content-Type": file.contentType } });
    },
  };
}
