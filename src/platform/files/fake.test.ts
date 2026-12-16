import { createFakeFileStore } from "./fake";
import { fileStoreContract } from "./contract";

const store = createFakeFileStore();

fileStoreContract("fake", () => ({ store, send: (url, init) => store.fetch(url, init) }));
