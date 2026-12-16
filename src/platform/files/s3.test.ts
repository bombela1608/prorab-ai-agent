import { afterAll, beforeAll } from "vitest";
import type { StartedTestContainer } from "testcontainers";
import { FILES_KEYS, startFiles } from "../../../test/containers";
import { fileStoreContract } from "./contract";
import type { FileStore } from "./index";
import { createBucketIfMissing, createS3FileStore, type S3Settings } from "./s3";

let container: StartedTestContainer;
let store: FileStore;

beforeAll(async () => {
  const started = await startFiles();
  container = started.container;
  const settings: S3Settings = {
    bucket: "contract-test",
    region: "us-east-1",
    endpoint: started.endpoint,
    forcePathStyle: true,
    ...FILES_KEYS,
  };
  await createBucketIfMissing(settings);
  store = createS3FileStore(settings);
}, 120_000);

afterAll(async () => {
  await container?.stop();
});

fileStoreContract("s3 with RustFS", () => ({ store, send: (url, init) => fetch(url, { ...init, body: init.body as BodyInit | undefined }) }));
