import { describe, expect, it } from "vitest";
import { approvedModels, modelSettingProblems, parseModelSetting } from "./settings";

const LOCAL = { online: false, production: false };

describe("parseModelSetting", () => {
  it("splits a fixed model into provider and model", () => {
    expect(parseModelSetting("openrouter:org/model-v1.2")).toEqual({ provider: "openrouter", model: "org/model-v1.2" });
    expect(parseModelSetting("bedrock:vendor.model-v1:0")).toEqual({ provider: "bedrock", model: "vendor.model-v1:0" });
  });

  it("refuses an unknown provider, a name that moves and an endpoint that may wait", () => {
    for (const value of ["gpt-model", "openai:model-v1", "openrouter:"]) expect(parseModelSetting(value)).toMatchObject({ problem: expect.stringContaining("<provider>:<model>") });
    for (const value of ["openrouter:~org/model", "openrouter:org/model-latest", "bedrock:model:default"]) expect(parseModelSetting(value)).toMatchObject({ problem: expect.stringContaining("fixed version") });
    for (const value of ["openrouter:org/model-v1:batch", "openrouter:org/model-v1:flex"]) expect(parseModelSetting(value)).toMatchObject({ problem: expect.stringContaining(":batch") });
  });
});

describe("modelSettingProblems", () => {
  it("accepts no model, and a fake with another fallback locally", () => {
    expect(modelSettingProblems({}, LOCAL)).toEqual([]);
    expect(modelSettingProblems({ AI_MODEL: "fake:written", AI_FALLBACK_MODEL: "openrouter:org/model-v1" }, LOCAL)).toEqual([]);
  });

  it("refuses a fallback without a main model or equal to it", () => {
    expect(modelSettingProblems({ AI_FALLBACK_MODEL: "fake:written" }, LOCAL)).toEqual([{ setting: "AI_FALLBACK_MODEL", problem: "is needed only with AI_MODEL" }]);
    expect(modelSettingProblems({ AI_MODEL: "fake:written", AI_FALLBACK_MODEL: "fake:written" }, LOCAL)).toEqual([{ setting: "AI_FALLBACK_MODEL", problem: "must be another model than AI_MODEL" }]);
  });

  it("refuses the fake in production, and online every model that has not passed the test conversations", () => {
    expect(approvedModels).toEqual([]);
    expect(modelSettingProblems({ AI_MODEL: "fake:written" }, { online: false, production: true })).toEqual([{ setting: "AI_MODEL", problem: "must not be fake in production" }]);
    expect(modelSettingProblems({ AI_MODEL: "openrouter:org/model-v1" }, { online: true, production: true })).toEqual([
      { setting: "AI_MODEL", problem: expect.stringContaining("approvedModels") },
    ]);
  });
});
