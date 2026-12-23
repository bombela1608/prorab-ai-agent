import { describe, expect, it } from "vitest";
import { languageModelContract, SAMPLE_REQUEST } from "./contract";
import { buildOpenRouterRequest, createOpenRouterModel, OPENROUTER_PROVIDER, OPENROUTER_URL, readOpenRouterAnswer, reasonOfStatus } from "./openrouter";

const ID = "openrouter:test-org/test-model-v1";

/** A fetch that answers like OpenRouter, and keeps the bodies it was sent. */
function stubbed(reply: (body: Record<string, unknown>, signal?: AbortSignal | null) => Promise<Response>) {
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const send = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push({ url, body });
    return reply(body, init.signal);
  }) as unknown as typeof fetch;
  return { send, sent };
}

const completion = (message: Record<string, unknown>) =>
  Response.json({ choices: [{ message }], usage: { prompt_tokens: 120, completion_tokens: 12, cost: 0.00031 } });

languageModelContract("openrouter", () => ({
  answering(answer) {
    const toolCalls = answer.toolCalls?.map((call) => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } }));
    const { send } = stubbed(async () => completion({ content: answer.text ?? null, tool_calls: toolCalls }));
    return createOpenRouterModel({ id: ID, apiKey: "test-key", send });
  },
  silent() {
    const { send } = stubbed((_, signal) => new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(signal.reason))));
    return createOpenRouterModel({ id: ID, apiKey: "test-key", send });
  },
  failing() {
    const { send } = stubbed(async () => new Response("Bad gateway", { status: 502 }));
    return createOpenRouterModel({ id: ID, apiKey: "test-key", send });
  },
}));

describe("OpenRouter requests (PILOT-B3, done when 5)", () => {
  it("carries the provider settings in every request: our providers, zero data retention, no training, no fp4", async () => {
    const { send, sent } = stubbed(async () => completion({ content: "Hello" }));
    const model = createOpenRouterModel({ id: ID, apiKey: "test-key", send });
    await model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 });
    await model.answer({ ...SAMPLE_REQUEST, tools: [] }, { timeoutMs: 1_000 });
    expect(sent).toHaveLength(2);
    for (const { url, body } of sent) {
      expect(url).toBe(OPENROUTER_URL);
      expect(body.model).toBe("test-org/test-model-v1");
      expect(body.provider).toEqual({ only: ["anyscale", "deepinfra", "fireworks"], zdr: true, data_collection: "deny", require_parameters: true, sort: "price", quantizations: [...OPENROUTER_PROVIDER.quantizations], allow_fallbacks: true });
      expect(body.provider).not.toHaveProperty("quantizations", expect.arrayContaining(["fp4"]));
    }
  });

  it("puts the instructions first, marked for the cache, then the conversation with its tool calls", () => {
    const body = buildOpenRouterRequest(
      {
        ...SAMPLE_REQUEST,
        messages: [
          ...SAMPLE_REQUEST.messages,
          { role: "assistant", text: "", toolCalls: [{ id: "c1", name: "find_slots", arguments: { service: "Windows" } }] },
          { role: "tool", toolCallId: "c1", name: "find_slots", result: "10:00, 14:00" },
        ],
      },
      "test-org/test-model-v1",
    );
    expect(body.messages[0]).toEqual({ role: "system", content: [{ type: "text", text: SAMPLE_REQUEST.instructions, cache_control: { type: "ephemeral" } }] });
    // The time of now is a message of the system after the conversation, without the mark of the cache (#685).
    expect(body.messages.slice(1).map((message) => message.role)).toEqual(["user", "assistant", "tool", "system"]);
    expect(body.messages.at(-1)).toEqual({ role: "system", content: [{ type: "text", text: SAMPLE_REQUEST.time }] });
    expect(body.messages[2]).toMatchObject({ tool_calls: [{ id: "c1", function: { name: "find_slots", arguments: '{"service":"Windows"}' } }] });
    expect(body.tools[0]).toEqual({ type: "function", function: SAMPLE_REQUEST.tools[0] });
    expect(body).toMatchObject({ max_tokens: 300, usage: { include: true } });
  });

  it("reads the cost that OpenRouter reports, and arguments that are not an object as none", () => {
    const answer = readOpenRouterAnswer(
      { choices: [{ message: { content: null, tool_calls: [{ id: "c1", function: { name: "find_slots", arguments: "not json" } }] } }], usage: { prompt_tokens: 5, completion_tokens: 2, cost: 0.0001 } },
      ID,
    );
    expect(answer).toEqual({ model: ID, text: "", toolCalls: [{ id: "c1", name: "find_slots", arguments: {} }], inputTokens: 5, outputTokens: 2, costUsd: 0.0001 });
    expect(() => readOpenRouterAnswer({ choices: [] }, ID)).toThrow(expect.objectContaining({ reason: "server" }));
  });

  it("lets the fallback answer when the provider is busy or broken, but not when it refuses the request", () => {
    expect([500, 502, 503, 404, 408, 429].map(reasonOfStatus)).toEqual(Array(6).fill("server"));
    expect([400, 401, 402, 403].map(reasonOfStatus)).toEqual(Array(4).fill("refused"));
  });
});
