import { EMBEDDING_DIMENSIONS, EmbedderUnavailableError, type Embedder } from "./index";

/** The model name of the fake. Its vectors are never compared with those of a real model. */
export const FAKE_MODEL = "fake-words-1024";

export interface FakeEmbedder extends Embedder {
  /** Texts embedded so far, oldest first. */
  readonly embedded: string[];
  /** Makes the next calls fail, as when the service cannot be reached for a moment. */
  failNext(count?: number): void;
  /** Makes every call fail at once until `recover`, as when the container is stopped. */
  stop(): void;
  /** Makes every call wait until its timeout and fail, until `recover`, as when the container does not answer. */
  hang(): void;
  recover(): void;
}

/** Words of a text: letters and digits, in lower case. */
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** A number for a word, the same in every process (FNV-1a). */
function hash(word: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < word.length; index += 1) {
    value ^= word.charCodeAt(index);
    value = Math.imul(value, 0x01000193) >>> 0;
  }
  return value;
}

/**
 * The vector of a text: each word adds to one of the EMBEDDING_DIMENSIONS places, and the vector is scaled to length 1.
 * Texts with the same words are close, so tests of search can tell a good passage from a bad one.
 */
function vectorOf(text: string): number[] {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of words(text)) vector[hash(word) % EMBEDDING_DIMENSIONS] += 1;
  const length = Math.hypot(...vector);
  // A text without words gets a fixed vector, so it still has length 1.
  if (length === 0) return vector.map((_, index) => (index === 0 ? 1 : 0));
  return vector.map((value) => value / length);
}

/**
 * Embedder in memory, for tests. Its vectors come from the words of a text, not from their meaning. With `keep: false`
 * it keeps no text, as the embedder of the demo company, which runs for months in the worker.
 */
export function createFakeEmbedder(options: { keep?: boolean } = {}): FakeEmbedder {
  const keep = options.keep ?? true;
  const embedded: string[] = [];
  let failures = 0;
  let mode: "up" | "stopped" | "hanging" = "up";
  return {
    model: FAKE_MODEL,
    embedded,
    failNext(count = 1) {
      failures = count;
    },
    stop() {
      mode = "stopped";
    },
    hang() {
      mode = "hanging";
    },
    recover() {
      mode = "up";
      failures = 0;
    },
    async embed(texts, options = {}) {
      if (mode === "hanging") {
        await new Promise((resolve) => setTimeout(resolve, options.timeoutMs ?? 0));
        throw new EmbedderUnavailableError();
      }
      if (mode === "stopped") throw new EmbedderUnavailableError();
      if (failures > 0) {
        failures -= 1;
        throw new EmbedderUnavailableError();
      }
      if (keep) embedded.push(...texts);
      return texts.map(vectorOf);
    },
  };
}
