// The interface LanguageModel of docs/architecture.md#interfaces (PILOT-B3.1, #437): one answer with tools, in the words
// of the product. The run of PILOT-B3.3 calls it; it never sees the fields of a provider.

/** A tool that the model may call, with its arguments as a JSON Schema object. */
export interface ModelTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** A call of a tool that the model asks for. `arguments` is the parsed JSON object the model wrote. */
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/** One message of the conversation that the model reads, oldest first. */
export type ModelMessage =
  | { role: "customer"; text: string }
  | { role: "assistant"; text: string; toolCalls?: ToolCall[] }
  | { role: "tool"; toolCallId: string; name: string; result: string };

export interface ModelRequest {
  /** The rules, the instructions of the owner and the facts of the company. They come first, so they can be cached. */
  instructions: string;
  tools: ModelTool[];
  messages: ModelMessage[];
  /**
   * The time of now, from the platform. It comes after the messages, in the place of the system, so it is never in the
   * customer's text and never in the cached instructions (decided by team in owner's absence, #685).
   */
  time: string;
  /** The longest answer, in tokens. */
  maxOutputTokens: number;
}

export interface ModelAnswer {
  /** The setting that answered, `<provider>:<model>`, so a run stores who answered. */
  model: string;
  text: string;
  toolCalls: ToolCall[];
  inputTokens: number;
  outputTokens: number;
  /** The cost in US dollars as the provider reports it, or null when it does not. */
  costUsd: number | null;
}

/** One model of one provider, as AI_MODEL or AI_FALLBACK_MODEL names it. */
export interface LanguageModel {
  /** `<provider>:<model>`, with a fixed version. */
  readonly id: string;
  /**
   * One answer: text, calls of tools, or both. Throws ModelUnavailableError when the provider does not answer within
   * `timeoutMs`, fails or refuses, so the caller can ask the fallback model.
   */
  answer(request: ModelRequest, options: { timeoutMs: number; signal?: AbortSignal }): Promise<ModelAnswer>;
}

/** Why a model gave no answer. `timeout` and `server` let the fallback answer, as PILOT-B3 decides. */
export const UNAVAILABLE_REASONS = ["timeout", "server", "unreachable", "refused", "not_connected"] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

/**
 * Thrown when a model gives no answer. The cause is the error of the provider. The message names the reason only, never
 * the messages of a conversation, because it goes to logs and error reports.
 */
export class ModelUnavailableError extends Error {
  readonly reason: UnavailableReason;

  constructor(reason: UnavailableReason, options?: { cause?: unknown }) {
    super(`The language model gave no answer: ${reason}.`, options);
    this.name = "ModelUnavailableError";
    this.reason = reason;
  }
}

/**
 * A model of a provider whose adapter does not send requests yet: the keys and accounts of OpenRouter and Bedrock are
 * for the owner (#437). It always says not_connected, so the conversation goes to a person.
 */
export function createUnconnectedModel(id: string): LanguageModel {
  return {
    id,
    async answer() {
      throw new ModelUnavailableError("not_connected");
    },
  };
}
