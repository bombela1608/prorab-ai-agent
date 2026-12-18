import { afterAll, beforeAll, expect, test } from "vitest";
import type { StartedTestContainer } from "testcontainers";
import { FILES_KEYS, startFiles } from "../../../test/containers";
import { fileStoreContract } from "./contract";
import type { FileStore } from "./index";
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
