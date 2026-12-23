import { ModelUnavailableError, type LanguageModel, type ModelAnswer, type ModelMessage, type ModelRequest, type ToolCall } from "./index";

// The adapter `openrouter` of LanguageModel (PILOT-B3): the request of the chat completions API and the reading of its
// answer. It sends nothing until the owner adds the key of our account (#437); then `createOpenRouterModel` gets it.

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

/**
 * The provider settings that every request carries, as PILOT-B3 decides: only the providers we name, with zero data
 * retention and no training on our data, each able to take every parameter; the cheapest first. Endpoints with fp4
 * quantization are left out, because they call tools less exactly (docs/tech-stack.md#ai-through-openrouter).
 * If none of them is free, the request fails and the fallback model answers.
 */
export const OPENROUTER_PROVIDER = Object.freeze({
  only: Object.freeze(["anyscale", "deepinfra", "fireworks"]),
  zdr: true,
  data_collection: "deny",
  require_parameters: true,
  sort: "price",
  quantizations: Object.freeze(["int4", "int8", "fp6", "fp8", "fp16", "bf16", "fp32", "unknown"]),
  allow_fallbacks: true,
});

/** HTTP statuses after which another model may answer: the provider is busy, gone or broken. */
const SERVER_STATUSES = new Set([404, 408, 429]);
const SERVER_ERROR_FROM = 500;

type OpenRouterMessage =
  | { role: "system"; content: { type: "text"; text: string; cache_control?: { type: "ephemeral" } }[] }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[] }
  | { role: "tool"; tool_call_id: string; content: string };

function messageOf(message: ModelMessage): OpenRouterMessage {
  if (message.role === "customer") return { role: "user", content: message.text };
  if (message.role === "tool") return { role: "tool", tool_call_id: message.toolCallId, content: message.result };
  const calls = (message.toolCalls ?? []).map((call) => ({ id: call.id, type: "function" as const, function: { name: call.name, arguments: JSON.stringify(call.arguments) } }));
  return calls.length > 0 ? { role: "assistant", content: message.text, tool_calls: calls } : { role: "assistant", content: message.text };
}

/**
 * The body of one request for `model`, the part after `openrouter:`. The instructions come first and are marked for the
 * cache, then the tools, as PILOT-B3 decides; the time of now is a message of the system after the conversation, outside
 * the cache (#685); `usage` asks OpenRouter for the cost of the request.
 */
export function buildOpenRouterRequest(request: ModelRequest, model: string) {
  return {
    model,
    messages: [{ role: "system", content: [{ type: "text", text: request.instructions, cache_control: { type: "ephemeral" } }] } as OpenRouterMessage, ...request.messages.map(messageOf), { role: "system", content: [{ type: "text", text: request.time }] }],
    tools: request.tools.map((tool) => ({ type: "function", function: { name: tool.name, description: tool.description, parameters: tool.parameters } })),
    max_tokens: request.maxOutputTokens,
    usage: { include: true },
    provider: OPENROUTER_PROVIDER,
  };
}

/** The arguments of a call as an object; text that is not a JSON object counts as no arguments, which the tool refuses. */
function argumentsOf(text: unknown): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(String(text ?? "{}"));
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The answer of OpenRouter in the words of the product. A body without a choice is a failure of the provider. */
export function readOpenRouterAnswer(body: unknown, id: string): ModelAnswer {
  const answer = body as {
    choices?: { message?: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  };
  const message = answer.choices?.[0]?.message;
  if (!message) throw new ModelUnavailableError("server");
  const toolCalls: ToolCall[] = (message.tool_calls ?? []).map((call) => ({ id: call.id, name: call.function.name, arguments: argumentsOf(call.function.arguments) }));
  return {
    model: id,
    text: message.content ?? "",
    toolCalls,
    inputTokens: answer.usage?.prompt_tokens ?? 0,
    outputTokens: answer.usage?.completion_tokens ?? 0,
    costUsd: typeof answer.usage?.cost === "number" ? answer.usage.cost : null,
  };
}

/** The reason of a failed HTTP answer: busy or broken lets the fallback answer; other statuses are refusals. */
export function reasonOfStatus(status: number): "server" | "refused" {
  return status >= SERVER_ERROR_FROM || SERVER_STATUSES.has(status) ? "server" : "refused";
}

/**
 * The OpenRouter model `id` (`openrouter:<model>`), which sends with `apiKey` through `send`, a fetch. The selection of
 * the model gives it no key yet, so it is used only by tests until the owner adds the key.
 */
export function createOpenRouterModel(input: { id: string; apiKey: string; send?: typeof fetch }): LanguageModel {
  const model = input.id.slice(input.id.indexOf(":") + 1);
  const send = input.send ?? fetch;
  return {
    id: input.id,
    async answer(request, { timeoutMs, signal }) {
      const timeout = AbortSignal.timeout(timeoutMs);
      const both = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let response: Response;
      try {
        response = await send(OPENROUTER_URL, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${input.apiKey}` },
          body: JSON.stringify(buildOpenRouterRequest(request, model)),
          signal: both,
        });
      } catch (error) {
        throw new ModelUnavailableError(both.aborted ? "timeout" : "unreachable", { cause: error });
      }
      if (!response.ok) throw new ModelUnavailableError(reasonOfStatus(response.status), { cause: new Error(`HTTP ${response.status}`) });
      let body: unknown;
      try {
        body = await response.json();
      } catch (error) {
        throw new ModelUnavailableError(both.aborted ? "timeout" : "server", { cause: error });
      }
      return readOpenRouterAnswer(body, input.id);
    },
  };
}
