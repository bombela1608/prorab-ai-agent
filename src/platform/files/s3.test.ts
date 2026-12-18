import { afterAll, beforeAll, expect, test } from "vitest";
import type { StartedTestContainer } from "testcontainers";
import { FILES_KEYS, startFiles } from "../../../test/containers";
import { fileStoreContract } from "./contract";
import type { FileStore } from "./index";
import { createBucketIfMissing, createS3FileStore, linkOrigin, type S3Settings } from "./s3";

let container: StartedTestContainer;
let store: FileStore;
let endpoint: string;
let settings: S3Settings;
const PAGE = "http://localhost:3999";

beforeAll(async () => {
  const started = await startFiles();
  container = started.container;
  endpoint = started.endpoint;
  settings = {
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

// The content security policy allows linkOrigin, so the links that the browser gets must be on it.
test("upload and download links are on the origin that the pages allow", async () => {
  const now = new Date();
  const upload = await store.uploadLink({ key: "csp/photo.png", contentType: "image/png", now });
  const download = await store.downloadLink({ key: "csp/photo.png", fileName: "photo.png", now });
  expect(new URL(upload.url).origin).toBe(linkOrigin(settings));
  expect(new URL(download.url).origin).toBe(linkOrigin(settings));
});

test("links of Amazon S3 are on the address of the bucket, or of the region when the bucket is in the path", async () => {
  for (const forcePathStyle of [false, true]) {
    const aws: S3Settings = { bucket: "prorab-files", region: "us-east-1", forcePathStyle, accessKeyId: "key", secretAccessKey: "secret" };
    const link = await createS3FileStore(aws).uploadLink({ key: "a.png", contentType: "image/png", now: new Date() });
    expect(new URL(link.url).origin).toBe(linkOrigin(aws));
  }
});
