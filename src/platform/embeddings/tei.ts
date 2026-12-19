import { EMBEDDING_DIMENSIONS, EmbedderUnavailableError, type Embedder } from "./index";

// The adapter `tei`: Text Embeddings Inference of Hugging Face with the model BGE-M3, in its own container. The image,
// the model revision and the start options are in compose.yaml and in PILOT-B2 of docs/milestones/pilot/backend.md.

/** The model and revision that the container serves. compose.yaml starts the container with the same values. */
export const TEI_MODEL = "BAAI/bge-m3@5617a9f61b028005a4858fdac845db406aefb181";

/** Texts in one request: the container starts with `--max-client-batch-size 16` and refuses more. */
export const TEI_BATCH_SIZE = 16;

/**
 * Longest wait for one call without a timeout of the caller. A passage takes half a second on 2 cores, so a batch of
 * 16 takes about 8 seconds; the rest is room for a busy container.
 */
export const TEI_TIMEOUT_MS = 60_000;

export interface TeiSettings {
  /** Address of the container, such as http://localhost:8081. */
  url: string;
}

/** Embedder that calls the route `/embed` of the container, in batches of TEI_BATCH_SIZE texts. */
export function createTeiEmbedder(settings: TeiSettings): Embedder {
  const endpoint = `${settings.url.replace(/\/+$/, "")}/embed`;

  async function batch(texts: string[], signal: AbortSignal): Promise<number[][]> {
    let vectors: unknown;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // The container cuts a text that is too long; vectors of length 1 make the cosine distance exact.
        body: JSON.stringify({ inputs: texts, normalize: true, truncate: true }),
        signal,
      });
      if (!response.ok) throw new Error(`The container answered ${response.status}.`);
      vectors = await response.json();
    } catch (error) {
      throw new EmbedderUnavailableError({ cause: error });
    }
    const valid =
      Array.isArray(vectors) &&
      vectors.length === texts.length &&
      vectors.every((vector) => Array.isArray(vector) && vector.length === EMBEDDING_DIMENSIONS && vector.every((value) => typeof value === "number"));
    if (!valid) throw new EmbedderUnavailableError({ cause: new Error("The container answered vectors of another shape.") });
    return vectors as number[][];
  }

  return {
    model: TEI_MODEL,
    async embed(texts, options = {}) {
      const signal = AbortSignal.timeout(options.timeoutMs ?? TEI_TIMEOUT_MS);
      const vectors: number[][] = [];
      for (let start = 0; start < texts.length; start += TEI_BATCH_SIZE) vectors.push(...(await batch(texts.slice(start, start + TEI_BATCH_SIZE), signal)));
      return vectors;
    },
  };
}
