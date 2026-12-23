import { describe, expect, it } from "vitest";
import { ModelUnavailableError, type LanguageModel, type ModelRequest } from "./index";

export interface LanguageModelHarness {
  /** A model that answers `answer` to the next request. */
  answering(answer: { text?: string; toolCalls?: { id: string; name: string; arguments: Record<string, unknown> }[] }): LanguageModel;
  /** A model whose provider takes the request and never answers. */
  silent(): LanguageModel;
  /** A model whose provider fails with an error of its server. */
  failing(): LanguageModel;
}

const TIMEOUT_MS = 50;
const PRIVATE_WORDS = "my private address is 12 Elm Street";

export const SAMPLE_REQUEST: ModelRequest = {
  instructions: "You answer the customers of Clean Windows Co. Book visits only through the tools.",
  tools: [{ name: "find_slots", description: "Free times for a service", parameters: { type: "object", properties: { service: { type: "string" } }, required: ["service"] } }],
  messages: [{ role: "customer", text: `Can you clean my windows tomorrow? ${PRIVATE_WORDS}` }],
  time: "(Now it is Tuesday, 2027-01-05, 09:30.)",
  maxOutputTokens: 300,
};

/** Tests that every LanguageModel adapter must pass (docs/architecture.md#interfaces). */
export function languageModelContract(name: string, harness: () => LanguageModelHarness) {
  describe(`LanguageModel contract: ${name}`, () => {
    it("returns the text of the answer, who answered and the tokens", async () => {
      const model = harness().answering({ text: "Yes, we have time tomorrow at 10." });
      const answer = await model.answer(SAMPLE_REQUEST, { timeoutMs: 5_000 });
      expect(answer).toMatchObject({ model: model.id, text: "Yes, we have time tomorrow at 10.", toolCalls: [] });
      expect(answer.inputTokens).toBeGreaterThan(0);
      expect(answer.outputTokens).toBeGreaterThan(0);
    });

    it("returns the calls of tools with their arguments as an object", async () => {
      const call = { id: "call-1", name: "find_slots", arguments: { service: "Window cleaning" } };
      const answer = await harness().answering({ toolCalls: [call] }).answer(SAMPLE_REQUEST, { timeoutMs: 5_000 });
      expect(answer.toolCalls).toEqual([call]);
    });

    it("gives up after timeoutMs with ModelUnavailableError timeout, so the fallback can answer", async () => {
      const started = Date.now();
      const failure = await harness().silent().answer(SAMPLE_REQUEST, { timeoutMs: TIMEOUT_MS }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ModelUnavailableError);
      expect((failure as ModelUnavailableError).reason).toBe("timeout");
      expect(Date.now() - started).toBeLessThan(TIMEOUT_MS * 20);
    });

    it("reports a failing provider as server, without the words of the conversation", async () => {
      const failure = await harness().failing().answer(SAMPLE_REQUEST, { timeoutMs: 5_000 }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(ModelUnavailableError);
      expect((failure as ModelUnavailableError).reason).toBe("server");
      expect((failure as Error).message).not.toContain(PRIVATE_WORDS);
    });
  });
}
