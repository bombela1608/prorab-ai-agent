import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, it } from "vitest";
import { embedderContract } from "./contract";
import { createFakeEmbedder } from "./fake";
import { createTeiEmbedder } from "./tei";

// The container with BGE-M3 needs a download of more than 2 GB and 2 GB of memory, which CI does not have. The contract
// runs against it when EMBEDDINGS_TEST_URL names a running container, such as the one of compose.yaml:
// `EMBEDDINGS_TEST_URL=http://localhost:8081 npx vitest run src/platform/embeddings/tei.test.ts`.
// It always runs against a stand-in that answers the route /embed as the container does, with the vectors of the fake.
const url = process.env.EMBEDDINGS_TEST_URL;
// --max-client-batch-size of compose.yaml.
const CONTAINER_BATCH_SIZE = 16;

let silent: Server;
let standIn: Server;
let silentUrl = "";
let standInUrl = "";

const listen = async (server: Server) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
};

beforeAll(async () => {
  // Takes each request and never answers, for the timeout.
  silent = createServer(() => {});
  silentUrl = await listen(silent);
  const vectors = createFakeEmbedder();
  standIn = createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => (body += part.toString()));
    request.on("end", () => {
      const { inputs, normalize } = JSON.parse(body) as { inputs: string[]; normalize: boolean };
      // The container refuses more texts than --max-client-batch-size, with 422.
      if (request.url !== "/embed" || !normalize || inputs.length > CONTAINER_BATCH_SIZE) {
        response.writeHead(422).end();
        return;
      }
      void vectors.embed(inputs).then((answer) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(answer)));
    });
  });
  standInUrl = await listen(standIn);
});

afterAll(async () => {
  for (const server of [silent, standIn]) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

const harness = (target: () => string) => () => ({
  embedder: createTeiEmbedder({ url: target() }),
  // Port 1 is never an embedding service, so the request fails at once.
  broken: () => createTeiEmbedder({ url: "http://127.0.0.1:1" }),
  silent: () => createTeiEmbedder({ url: silentUrl }),
});

embedderContract("tei with a stand-in of the container", harness(() => standInUrl));

if (url) {
  embedderContract("tei", harness(() => url));
} else {
  describe("Embedder contract: tei", () => {
    it.skip("needs EMBEDDINGS_TEST_URL with a running container", () => {});
  });
}
