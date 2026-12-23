import { afterEach, describe, expect, it, vi } from "vitest";

describe("languageModels", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function select(env: Record<string, string>) {
    vi.resetModules();
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const { languageModels } = await import("./select");
    return languageModels();
  }

  it("selects no model without AI_MODEL, so conversations go to people", async () => {
    expect(await select({ AI_MODEL: "", AI_FALLBACK_MODEL: "" })).toEqual({ main: null, fallback: null });
  });

  it("selects the model that the settings name, and OpenRouter answers not_connected until its key is added", async () => {
    const { main, fallback } = await select({ AI_MODEL: "fake:written", AI_FALLBACK_MODEL: "openrouter:org/model-v1" });
    expect(main?.id).toBe("fake:written");
    expect(fallback?.id).toBe("openrouter:org/model-v1");
    const failure = await fallback?.answer({ instructions: "", tools: [], messages: [], time: "", maxOutputTokens: 10 }, { timeoutMs: 100 }).catch((error: unknown) => error);
    // resetModules loads a second copy of the error class, so the test compares its name and reason.
    expect(failure).toMatchObject({ name: "ModelUnavailableError", reason: "not_connected" });
  });
});
