import { describe, expect, it } from "vitest";
import { newId } from "@/platform/ids";
import { FileNotFoundError, type FileStore } from "./index";

export interface FileStoreHarness {
  store: FileStore;
  /** Sends a request to a link, as a browser does. */
  send(url: string, init: { method: "GET" | "PUT"; body?: Uint8Array; headers?: Record<string, string> }): Promise<Response>;
}

/** Tests that every FileStore adapter must pass. */
export function fileStoreContract(name: string, harness: () => FileStoreHarness) {
  describe(`FileStore contract: ${name}`, () => {
    const content = new TextEncoder().encode("Invoice 1001");

    async function upload(key: string) {
      const { store, send } = harness();
      const link = await store.uploadLink({ key, contentType: "application/pdf", size: content.length, now: new Date() });
      const answer = await send(link.url, { method: "PUT", body: content, headers: link.headers });
      expect(answer.ok).toBe(true);
    }

    it("keeps a file uploaded through an upload link", async () => {
      const key = `tenant-a/${newId()}`;
      await upload(key);
      expect(await harness().store.read(key)).toEqual(content);
    });

    it("gives the content through a download link", async () => {
      const key = `tenant-a/${newId()}`;
      await upload(key);
      const { store, send } = harness();
      const link = await store.downloadLink({ key, fileName: "Invoice 1001.pdf", now: new Date() });
      expect(link.method).toBe("GET");
      const answer = await send(link.url, { method: "GET" });
      expect(new Uint8Array(await answer.arrayBuffer())).toEqual(content);
    });

    it("makes a download link that ends after 5 minutes", async () => {
      const now = new Date();
      const link = await harness().store.downloadLink({ key: `tenant-a/${newId()}`, fileName: "a.pdf", now });
      expect(link.expiresAt.getTime() - now.getTime()).toBe(5 * 60 * 1000);
    });

    it("refuses an upload with another content type", async () => {
      const { store, send } = harness();
      const key = `tenant-a/${newId()}`;
      const link = await store.uploadLink({ key, contentType: "application/pdf", size: content.length, now: new Date() });
      const answer = await send(link.url, { method: "PUT", body: content, headers: { "Content-Type": "text/html" } });
      expect(answer.ok).toBe(false);
    });

    it("refuses an upload of another size than the link names", async () => {
      const { store, send } = harness();
      const key = `tenant-a/${newId()}`;
      const link = await store.uploadLink({ key, contentType: "application/pdf", size: content.length, now: new Date() });
      const larger = new Uint8Array(content.length + 1);
      larger.set(content);
      expect((await send(link.url, { method: "PUT", body: larger, headers: link.headers })).ok).toBe(false);
      await expect(store.size(key)).rejects.toBeInstanceOf(FileNotFoundError);
    });

    it("tells the size of a file and gives its first bytes, without the rest", async () => {
      const key = `tenant-a/${newId()}`;
      await upload(key);
      const { store } = harness();
      expect(await store.size(key)).toBe(content.length);
      expect(await store.readStart(key, 7)).toEqual(content.slice(0, 7));
      expect(await store.readStart(key, content.length + 100)).toEqual(content);
      expect(await store.readStart(key, 0)).toEqual(new Uint8Array());
    });

    it("gives no first bytes of an empty file", async () => {
      const key = `tenant-a/${newId()}`;
      const { store } = harness();
      await store.write({ key, content: new Uint8Array(), contentType: "text/plain" });
      expect(await store.size(key)).toBe(0);
      expect(await store.readStart(key, 7)).toEqual(new Uint8Array());
      await expect(store.readStart(`tenant-a/${newId()}`, 0)).rejects.toBeInstanceOf(FileNotFoundError);
    });

    it("keeps a file that the server writes, and gives it through a download link", async () => {
      const key = `tenant-a/${newId()}`;
      const { store, send } = harness();
      await store.write({ key, content, contentType: "application/pdf" });
      expect(await store.read(key)).toEqual(content);
      const link = await store.downloadLink({ key, fileName: "Invoice 1001.pdf", now: new Date() });
      expect(new Uint8Array(await (await send(link.url, { method: "GET" })).arrayBuffer())).toEqual(content);
    });

    it("reports a missing file with FileNotFoundError", async () => {
      const key = `tenant-a/${newId()}`;
      await expect(harness().store.read(key)).rejects.toBeInstanceOf(FileNotFoundError);
      await expect(harness().store.size(key)).rejects.toBeInstanceOf(FileNotFoundError);
      await expect(harness().store.readStart(key, 7)).rejects.toBeInstanceOf(FileNotFoundError);
      await expect(harness().store.copy({ from: key, to: `tenant-a/${newId()}` })).rejects.toBeInstanceOf(FileNotFoundError);
    });

    it("copies a file to a key that a later upload to the old key does not change", async () => {
      const key = `tenant-a/files/${newId()}`;
      const copy = `tenant-a/checked/${newId()}`;
      await upload(key);
      const { store, send } = harness();
      await store.copy({ from: key, to: copy });
      expect(await store.read(copy)).toEqual(content);
      // The upload link of the old key still works: content sent with it reaches only the old key.
      const other = new TextEncoder().encode("Invoice 9999");
      const link = await store.uploadLink({ key, contentType: "application/pdf", size: other.length, now: new Date() });
      expect((await send(link.url, { method: "PUT", body: other, headers: link.headers })).ok).toBe(true);
      expect(await store.read(key)).toEqual(other);
      expect(await store.read(copy)).toEqual(content);
    });

    it("deletes a file, and deleting it again is no error", async () => {
      const key = `tenant-a/${newId()}`;
      await upload(key);
      const { store } = harness();
      await store.delete(key);
      await store.delete(key);
      await expect(store.read(key)).rejects.toBeInstanceOf(FileNotFoundError);
    });

    it("deletes every file of a folder, and keeps the files of a folder with a longer name", async () => {
      const { store } = harness();
      const folder = newId();
      const inside = [`${folder}/files/${newId()}`, `${folder}/invoices/${newId()}.pdf`];
      const outside = `${folder}-2/files/${newId()}`;
      for (const key of [...inside, outside]) await store.write({ key, content, contentType: "application/pdf" });

      expect(await store.folderEmpty(folder)).toBe(false);
      expect(await store.deleteFolder(folder)).toBe(2);
      expect(await store.folderEmpty(folder)).toBe(true);
      for (const key of inside) await expect(store.read(key)).rejects.toBeInstanceOf(FileNotFoundError);
      expect(await store.read(outside)).toEqual(content);
      expect(await store.deleteFolder(folder)).toBe(0);
    });

    it("refuses to delete a folder without a name, which would be every file", async () => {
      await expect(harness().store.deleteFolder("")).rejects.toThrow();
      await expect(harness().store.folderEmpty("")).rejects.toThrow();
    });
  });
}
