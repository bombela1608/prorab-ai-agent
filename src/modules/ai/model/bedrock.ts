import { ModelUnavailableError, type ModelAnswer, type ModelMessage, type ModelRequest } from "./index";

// The adapter `bedrock` of LanguageModel (PILOT-B3), the fallback model: the body of the Converse API and the reading of
// its answer. Sending needs a signed AWS request and the access of the owner (#437), so it comes with the account.

/** Marks the end of the part that Bedrock caches: the instructions, then the tools, as PILOT-B3 decides. */
const CACHE_POINT = { cachePoint: { type: "default" } } as const;

type Block = { text: string } | { toolUse: { toolUseId: string; name: string; input: Record<string, unknown> } } | { toolResult: { toolUseId: string; content: { text: string }[] } };

/**
 * The messages in the order Bedrock wants them: the customer and the results of tools speak as `user`, and messages of
 * one side in a row join into one, because Converse refuses two messages of one role in a row.
 */
function messagesOf(messages: ModelMessage[]): { role: "user" | "assistant"; content: Block[] }[] {
  const joined: { role: "user" | "assistant"; content: Block[] }[] = [];
  for (const message of messages) {
    const role = message.role === "assistant" ? "assistant" : "user";
    const blocks: Block[] =
      message.role === "customer"
        ? [{ text: message.text }]
        : message.role === "tool"
          ? [{ toolResult: { toolUseId: message.toolCallId, content: [{ text: message.result }] } }]
          : [...(message.text ? [{ text: message.text }] : []), ...(message.toolCalls ?? []).map((call) => ({ toolUse: { toolUseId: call.id, name: call.name, input: call.arguments } }))];
    const last = joined.at(-1);
    if (last && last.role === role) last.content.push(...blocks);
    else joined.push({ role, content: blocks });
  }
  return joined;
}

/** The body of one Converse request. The model goes in the address, not in the body. */
export function buildBedrockRequest(request: ModelRequest) {
  return {
    // Converse takes the system only before the conversation: the time of now goes after the cache point, so the cached
    // part stays the same, and never inside a message of the customer (#685).
    system: [{ text: request.instructions }, CACHE_POINT, { text: request.time }],
    messages: messagesOf(request.messages),
    toolConfig: { tools: [...request.tools.map((tool) => ({ toolSpec: { name: tool.name, description: tool.description, inputSchema: { json: tool.parameters } } })), CACHE_POINT] },
    inferenceConfig: { maxTokens: request.maxOutputTokens },
  };
}

/**
 * The answer of Converse in the words of the product. Bedrock reports no cost; the prices of the fallback model come
 * with the run of PILOT-B3.3, which stores the cost.
 */
export function readBedrockAnswer(body: unknown, id: string): ModelAnswer {
  const answer = body as {
    output?: { message?: { content?: ({ text?: string; toolUse?: { toolUseId: string; name: string; input?: Record<string, unknown> } })[] } };
    usage?: { inputTokens?: number; outputTokens?: number };
  };
  const content = answer.output?.message?.content;
  if (!content) throw new ModelUnavailableError("server");
  return {
    model: id,
    text: content.flatMap((block) => (block.text === undefined ? [] : [block.text])).join(""),
    toolCalls: content.flatMap((block) => (block.toolUse ? [{ id: block.toolUse.toolUseId, name: block.toolUse.name, arguments: block.toolUse.input ?? {} }] : [])),
    inputTokens: answer.usage?.inputTokens ?? 0,
    outputTokens: answer.usage?.outputTokens ?? 0,
    costUsd: null,
  };
}
