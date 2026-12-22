import { config } from "@/platform/config";
import { isDemoCompany } from "@/platform/demo";
import { createFakeEmbedder } from "./fake";
import { createTeiEmbedder } from "./tei";

/** Length of every vector: the column `knowledge_chunk.embedding` is vector(1024), as BGE-M3 makes it. */
export const EMBEDDING_DIMENSIONS = 1024;

/** Turns texts into vectors that can be compared by meaning. See docs/architecture.md#interfaces. */
export interface Embedder {
  /**
   * The model with its exact version, such as `BAAI/bge-m3@<revision>`. It is stored with each vector, because vectors
   * of two models cannot be compared.
   */
  readonly model: string;
  /**
   * Returns one vector of EMBEDDING_DIMENSIONS numbers per text, in the order of the texts, each of length 1. A text
   * that is too long is cut. Throws EmbedderUnavailableError when the service does not answer within `timeoutMs`, or
   * refuses.
   */
  embed(texts: string[], options?: { timeoutMs?: number }): Promise<number[][]>;
}

/**
 * Thrown when the embedding service cannot be reached, does not answer in time, or refuses. The cause is the error of
 * the service. The message never contains the texts, because it goes to logs and error reports.
 */
export class EmbedderUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The embedding service did not answer.", options);
    this.name = "EmbedderUnavailableError";
  }
}

/** The model name of an embedder that no setting selects. No vector is ever stored with it. */
export const NO_MODEL = "none";

/**
 * An embedder for a process without EMBEDDINGS_ADAPTER: it never answers. Search then uses words only, and reading a
 * document fails with `service_unavailable` after its repeats. Online the setting waits for the container in infra/.
 */
function createMissingEmbedder(): Embedder {
  return {
    model: NO_MODEL,
    async embed() {
      throw new EmbedderUnavailableError();
    },
  };
}

let current: Embedder | undefined;

/** Returns the embedder that EMBEDDINGS_ADAPTER selects. */
export function embedder(): Embedder {
  if (!current) {
    const settings = config();
    current =
      settings.EMBEDDINGS_ADAPTER === "tei"
        ? createTeiEmbedder({ url: settings.EMBEDDINGS_URL! })
        : settings.EMBEDDINGS_ADAPTER === "fake"
          ? createFakeEmbedder()
          : createMissingEmbedder();
  }
  return current;
}

let demo: Embedder | undefined;

/**
 * The embedder for the documents and searches of a company: the fake for a copy of the demo company, so the demo makes no
 * request to the embedding service (PILOT-B11), else the embedder of EMBEDDINGS_ADAPTER. Cost: isDemoCompany.
 */
export async function embedderFor(tenantId: string): Promise<Embedder> {
  if (!(await isDemoCompany(tenantId))) return embedder();
  demo ??= createFakeEmbedder({ keep: false });
  return demo;
}
