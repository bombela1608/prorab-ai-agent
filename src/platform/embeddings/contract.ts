import { describe, expect, it } from "vitest";
import { EMBEDDING_DIMENSIONS, EmbedderUnavailableError, type Embedder } from "./index";

export interface EmbedderHarness {
  embedder: Embedder;
  /** An embedder whose service cannot be reached. */
  broken(): Embedder;
  /** An embedder whose service takes the request and never answers. */
  silent(): Embedder;
}

const dot = (a: number[], b: number[]) => a.reduce((sum, value, index) => sum + value * b[index], 0);

/** Tests that every Embedder adapter must pass. */
export function embedderContract(name: string, harness: () => EmbedderHarness) {
  describe(`Embedder contract: ${name}`, () => {
    it("returns one vector of 1,024 numbers and length 1 per text, in order", async () => {
      const { embedder } = harness();
      const vectors = await embedder.embed(["Window cleaning", "Gutter repair", "Opening hours"]);
      expect(vectors).toHaveLength(3);
      for (const vector of vectors) {
        expect(vector).toHaveLength(EMBEDDING_DIMENSIONS);
        expect(Math.hypot(...vector)).toBeCloseTo(1, 3);
      }
      const [again] = await embedder.embed(["Gutter repair"]);
      expect(dot(again, vectors[1])).toBeCloseTo(1, 3);
    });

    it("puts a question closer to the passage that answers it than to another one", async () => {
      const { embedder } = harness();
      const [question, answer, other] = await embedder.embed([
        "How much does window cleaning cost?",
        "Window cleaning costs 120 dollars for a house with two floors.",
        "The office is closed on public holidays.",
      ]);
      expect(dot(question, answer)).toBeGreaterThan(dot(question, other));
    });

    it("embeds more texts than one request of the service takes", async () => {
      const texts = Array.from({ length: 40 }, (_, index) => `Passage number ${index} about service ${index}`);
      const vectors = await harness().embedder.embed(texts);
      expect(vectors).toHaveLength(40);
      const [single] = await harness().embedder.embed([texts[37]]);
      expect(dot(single, vectors[37])).toBeCloseTo(1, 3);
    });

    it("reports a service that cannot be reached with EmbedderUnavailableError, without the texts", async () => {
      const failure = await harness().broken().embed(["A private question of a customer"]).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(EmbedderUnavailableError);
      expect((failure as Error).message).not.toContain("private question");
    });

    it("gives up after the timeout of the caller", async () => {
      const started = Date.now();
      const failure = await harness().silent().embed(["Opening hours"], { timeoutMs: 200 }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(EmbedderUnavailableError);
      expect(Date.now() - started).toBeLessThan(2_000);
    });
  });
}
