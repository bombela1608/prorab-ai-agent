import { DOWNLOAD_LINK_MINUTES, FileNotFoundError, UPLOAD_LINK_MINUTES, type FileStore } from "./index";

// Links of the fake start with this address. Only `fetch` of the fake store answers them.
const FAKE_ADDRESS = "https://files.fake.invalid/";

export interface FakeFileStore extends FileStore {
  /** Answers the links of this store, as the S3 service answers its links. */
  fetch(url: string, init?: { method?: string; body?: Uint8Array; headers?: Record<string, string>; now?: Date }): Promise<Response>;
}

/** File store in memory, for tests. */
export function createFakeFileStore(): FakeFileStore {
  const files = new Map<string, { content: Uint8Array; contentType: string }>();
  const links = new Map<string, { key: string; method: "GET" | "PUT"; contentType?: string; expiresAt: Date }>();
  let counter = 0;

  const link = (key: string, method: "GET" | "PUT", minutes: number, now: Date, contentType?: string) => {
    counter += 1;
    const url = `${FAKE_ADDRESS}${counter}`;
    const expiresAt = new Date(now.getTime() + minutes * 60 * 1000);
    links.set(url, { key, method, contentType, expiresAt });
    return { url, expiresAt };
  };

  return {
    async uploadLink({ key, contentType, now }) {
      const { url, expiresAt } = link(key, "PUT", UPLOAD_LINK_MINUTES, now, contentType);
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
      const file = files.get(key);
      if (!file) throw new FileNotFoundError(key);
      return file.content;
    },

    async delete(key) {
      files.delete(key);
    },

    async fetch(url, init = {}) {
      const found = links.get(url);
      const method = init.method ?? "GET";
      if (!found || found.method !== method || found.expiresAt <= (init.now ?? new Date())) {
        return new Response(null, { status: 403 });
      }
      if (method === "PUT") {
        if (init.headers?.["Content-Type"] !== found.contentType) return new Response(null, { status: 403 });
        files.set(found.key, { content: init.body ?? new Uint8Array(), contentType: found.contentType! });
        return new Response(null, { status: 200 });
      }
      const file = files.get(found.key);
      if (!file) return new Response(null, { status: 404 });
      return new Response(file.content.slice(), { status: 200, headers: { "Content-Type": file.contentType } });
    },
  };
}
