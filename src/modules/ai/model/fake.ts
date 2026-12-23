import { ModelUnavailableError, type LanguageModel, type ModelAnswer, type ModelRequest, type ToolCall, type UnavailableReason } from "./index";

/** The id of the fake, as AI_MODEL names it for tests and local work. */
export const FAKE_MODEL_ID = "fake:written";

/** A written answer: text, calls of tools, or both. */
export interface WrittenAnswer {
  text?: string;
  toolCalls?: ToolCall[];
}

export interface FakeLanguageModel extends LanguageModel {
  /** Requests answered so far, oldest first, so a test reads what the model was given. */
  readonly requests: ModelRequest[];
  /** Queues answers, given in order; after the last one the fake answers with `fallback`. */
  write(...answers: WrittenAnswer[]): void;
  /** The written answers that are still queued. */
  pending(): number;
  /** Makes the next calls fail with this reason, as when the provider fails for a moment. */
  failNext(reason: UnavailableReason, count?: number): void;
  /** Makes every call wait until its timeout, until `recover`, as when the provider does not answer. */
  hang(): void;
  recover(): void;
}

/** Tokens of a text as the fake counts them: one per word, so tests can compare costs without a tokenizer. */
const tokensOf = (text: string) => text.split(/\s+/).filter(Boolean).length;

/**
 * A language model in memory with written answers, for tests, local work and the build of the demo company. It reads
 * nothing of the request and reports `costUsd` per answer, or no cost. `fallback` answers when no written answer is left.
 */
export function createFakeLanguageModel(options: { id?: string; fallback?: WrittenAnswer; costUsd?: number } = {}): FakeLanguageModel {
  const id = options.id ?? FAKE_MODEL_ID;
  const requests: ModelRequest[] = [];
  const queue: WrittenAnswer[] = [];
  const failures: UnavailableReason[] = [];
  let hanging = false;
  return {
    id,
    requests,
    write(...answers) {
      queue.push(...answers);
    },
    pending: () => queue.length,
    failNext(reason, count = 1) {
      for (let index = 0; index < count; index += 1) failures.push(reason);
    },
    hang() {
      hanging = true;
    },
    recover() {
      hanging = false;
      failures.length = 0;
    },
    async answer(request, { timeoutMs, signal }): Promise<ModelAnswer> {
      requests.push(structuredClone(request));
      if (signal?.aborted) throw new ModelUnavailableError("timeout", { cause: signal.reason });
      if (hanging) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, timeoutMs);
          signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            resolve();
          });
        });
        throw new ModelUnavailableError("timeout");
      }
      const failure = failures.shift();
      if (failure) throw new ModelUnavailableError(failure);
      const written = queue.shift() ?? options.fallback ?? { text: "" };
      const text = written.text ?? "";
      const read = [request.instructions, ...request.messages.map((message) => ("text" in message ? message.text : message.result))].join(" ");
      return { model: id, text, toolCalls: structuredClone(written.toolCalls ?? []), inputTokens: tokensOf(read), outputTokens: tokensOf(text), costUsd: options.costUsd ?? null };
    },
  };
}
