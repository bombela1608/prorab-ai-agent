import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

  // PILOT-I1: the end-to-end tests write answers for the worker into AI_FAKE_ANSWERS_FILE.
  it("takes answers from its file one by one, after those written in memory, then the fallback", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "fake-model-")), "answers.json");
    const model = createFakeLanguageModel({ answersFile: file, fallback: { text: "Fallback." } });
    expect((await model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 })).text).toBe("Fallback.");
    writeFileSync(file, JSON.stringify([{ text: "From the file." }, { toolCalls: [{ id: "call-1", name: "find_times", arguments: {} }] }]));
    model.write({ text: "From memory." });
    expect((await model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 })).text).toBe("From memory.");
    expect((await model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 })).text).toBe("From the file.");
    expect((await model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 })).toolCalls).toEqual([{ id: "call-1", name: "find_times", arguments: {} }]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);
    expect((await model.answer(SAMPLE_REQUEST, { timeoutMs: 1_000 })).text).toBe("Fallback.");
  });
});
