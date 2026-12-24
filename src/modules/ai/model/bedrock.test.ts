import { describe, expect, it } from "vitest";
import { buildBedrockRequest, readBedrockAnswer } from "./bedrock";
import { SAMPLE_REQUEST } from "./contract";

const ID = "bedrock:test.model-v1:0";

describe("Bedrock Converse requests", () => {
  it("caches the instructions and the tools, and joins messages of one side in a row", () => {
    const body = buildBedrockRequest({
      ...SAMPLE_REQUEST,
      messages: [
        { role: "customer", text: "Hello" },
        { role: "customer", text: "Windows tomorrow?" },
        { role: "assistant", text: "Let me look.", toolCalls: [{ id: "c1", name: "find_slots", arguments: { service: "Windows" } }] },
        { role: "tool", toolCallId: "c1", name: "find_slots", result: "10:00" },
      ],
    });
    // The time of now comes after the cache point, so the cached part stays the same (#685).
    expect(body.system).toEqual([{ text: SAMPLE_REQUEST.instructions }, { cachePoint: { type: "default" } }, { text: SAMPLE_REQUEST.time }]);
    expect(body.toolConfig.tools.at(-1)).toEqual({ cachePoint: { type: "default" } });
    expect(body.toolConfig.tools[0]).toEqual({ toolSpec: { name: "find_slots", description: "Free times for a service", inputSchema: { json: SAMPLE_REQUEST.tools[0].parameters } } });
    expect(body.messages).toEqual([
      { role: "user", content: [{ text: "Hello" }, { text: "Windows tomorrow?" }] },
      { role: "assistant", content: [{ text: "Let me look." }, { toolUse: { toolUseId: "c1", name: "find_slots", input: { service: "Windows" } } }] },
      { role: "user", content: [{ toolResult: { toolUseId: "c1", content: [{ text: "10:00" }] } }] },
    ]);
    expect(body.inferenceConfig).toEqual({ maxTokens: 300 });
  });

  it("reads text and tool calls, with no cost, and an answer without content as a failure of the server", () => {
    const answer = readBedrockAnswer(
      { output: { message: { content: [{ text: "One moment." }, { toolUse: { toolUseId: "c2", name: "find_slots", input: { service: "Gutters" } } }] } }, usage: { inputTokens: 40, outputTokens: 9 } },
      ID,
    );
    expect(answer).toEqual({ model: ID, text: "One moment.", toolCalls: [{ id: "c2", name: "find_slots", arguments: { service: "Gutters" } }], inputTokens: 40, outputTokens: 9, costUsd: null });
    expect(() => readBedrockAnswer({}, ID)).toThrow(expect.objectContaining({ reason: "server" }));
  });
});
