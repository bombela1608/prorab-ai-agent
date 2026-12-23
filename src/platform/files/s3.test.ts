import { afterAll, beforeAll, expect, test } from "vitest";
import type { StartedTestContainer } from "testcontainers";
import { FILES_KEYS, startFiles } from "../../../test/containers";
import { fileStoreContract } from "./contract";
import type { FileStore } from "./index";
import { LOCAL_ORIGINS } from "../../../scripts/create-bucket";
import { createBucketIfMissing, createS3FileStore, type S3Settings } from "./s3";

let container: StartedTestContainer;
let store: FileStore;
let endpoint: string;
const PAGE = "http://localhost:3999";

beforeAll(async () => {
  const started = await startFiles();
  container = started.container;
  endpoint = started.endpoint;
  const settings: S3Settings = {
    bucket: "contract-test",
    region: "us-east-1",
    endpoint: started.endpoint,
    forcePathStyle: true,
    ...FILES_KEYS,
  };
  await createBucketIfMissing(settings, [PAGE]);
  store = createS3FileStore(settings);
}, 120_000);

afterAll(async () => {
  await container?.stop();
});

fileStoreContract("s3 with RustFS", () => ({ store, send: (url, init) => fetch(url, { ...init, body: init.body as BodyInit | undefined }) }));

test("a page of the app may upload to the bucket from the browser", async () => {
  const asked = await fetch(`${endpoint}/contract-test/photo.png`, {
    method: "OPTIONS",
    headers: { Origin: PAGE, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "content-type" },
  });
  expect(asked.headers.get("access-control-allow-origin")).toBe(PAGE);
});

test("locally a page on any port of localhost may upload, and no other site", async () => {
  const settings: S3Settings = { bucket: "local-ports", region: "us-east-1", endpoint, forcePathStyle: true, ...FILES_KEYS };
  await createBucketIfMissing(settings, LOCAL_ORIGINS);
  const allowed = async (origin: string) =>
    (
      await fetch(`${endpoint}/local-ports/photo.png`, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "PUT", "Access-Control-Request-Headers": "content-type" },
      })
    ).headers.get("access-control-allow-origin");
  expect(await allowed("http://localhost:3001")).toBe("http://localhost:3001");
  expect(await allowed("http://localhost:41234")).toBe("http://localhost:41234");
  expect(await allowed("https://example.com")).not.toBe("https://example.com");
});

test("a download keeps the name of the file, also with ' ( ) and letters beyond ASCII", async () => {
  const key = `tenant-a/${Date.now()}`;
  await store.write({ key, content: new TextEncoder().encode("%PDF-1.7"), contentType: "application/pdf" });
  const link = await store.downloadLink({ key, fileName: "O'Brien (1) Köln.pdf", now: new Date() });
  const disposition = (await fetch(link.url)).headers.get("content-disposition");
  // RFC 5987 allows only these characters unescaped; ' would end the value early, so strict clients drop it.
  expect(disposition).toContain("filename*=UTF-8''O%27Brien%20%281%29%20K%C3%B6ln.pdf");
  // Clients that do not read filename* get the name with its letters beyond ASCII replaced.
  expect(disposition).toContain(`filename="O'Brien (1) K_ln.pdf"`);
});
