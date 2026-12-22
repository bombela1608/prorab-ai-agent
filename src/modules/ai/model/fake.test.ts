import { describe, expect, it } from "vitest";
import { languageModelContract, SAMPLE_REQUEST } from "./contract";
import { createFakeLanguageModel } from "./fake";

languageModelContract("fake", () => ({
  answering(answer) {
    const model = createFakeLanguageModel();
    model.write(answer);
    return model;
  },
  silent() {
    const model = createFakeLanguageModel();
    model.hang();
    return model;
  },
  failing() {
    const model = createFakeLanguageModel();
    model.failNext("server");
    return model;
  },
}));

describe("createFakeLanguageModel", () => {
  it("keeps the requests it was given and answers again after a failure", async () => {
    const model = createFakeLanguageModel({ fallback: { text: "A person will answer soon." } });
    model.failNext("timeout");
    await expect(model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 })).rejects.toMatchObject({ reason: "timeout" });
    expect((await model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 })).text).toBe("A person will answer soon.");
    expect(model.requests).toHaveLength(2);
    expect(model.requests[0]).toEqual(SAMPLE_REQUEST);
  });
});
