// The settings AI_MODEL and AI_FALLBACK_MODEL of PILOT-B3 ("Decided"): `<provider>:<model>`, a fixed version, and online
// only a model of approvedModels. src/platform/config checks them when a process starts. No imports, so config can read it.

/** The providers of real models, and the fake for tests and local work. */
export const MODEL_PROVIDERS = ["openrouter", "bedrock", "fake"] as const;
export type ModelProvider = (typeof MODEL_PROVIDERS)[number];

/** The fake provider, which production refuses as it refuses every fake adapter. */
export const FAKE_PROVIDER = "fake";

/**
 * Models that may be set outside local work. A model gets here only after it has passed all 50 test conversations,
 * attacks included (PILOT-B3, done when 1 and 2), which runs in B3.7 (#443). Until then the list is empty, and an image
 * with AI_MODEL set does not start.
 */
export const approvedModels: readonly string[] = Object.freeze([]);

/**
 * Parts of a model name that move to another model over time: `latest` and the like, a leading `~` of OpenRouter, and
 * endpoints that may wait or stop (`:batch`, `:flex`), which a chat cannot use (docs/tech-stack.md#ai-through-openrouter).
 */
const MOVING_WORDS = ["latest", "current", "stable", "default"];
const WAITING_VARIANTS = [":batch", ":flex"];

export interface ModelSetting {
  provider: ModelProvider;
  model: string;
}

/** The setting split into provider and model, or the problem in words for ConfigError. */
export function parseModelSetting(value: string): ModelSetting | { problem: string } {
  const colon = value.indexOf(":");
  const provider = colon < 0 ? "" : value.slice(0, colon);
  const model = colon < 0 ? "" : value.slice(colon + 1);
  if (!MODEL_PROVIDERS.includes(provider as ModelProvider) || model === "") {
    return { problem: `must be <provider>:<model> with a provider of ${MODEL_PROVIDERS.join(", ")}` };
  }
  const words = model.toLowerCase().split(/[^a-z0-9]+/);
  if (model.startsWith("~") || MOVING_WORDS.some((word) => words.includes(word))) {
    return { problem: "must name a fixed version of a model, not a name that moves such as latest" };
  }
  if (WAITING_VARIANTS.some((variant) => model.toLowerCase().endsWith(variant))) {
    return { problem: "must not be an endpoint that can wait or stop, such as :batch" };
  }
  return { provider: provider as ModelProvider, model };
}

/**
 * The problems of AI_MODEL and AI_FALLBACK_MODEL together, empty when both are right. `online` is true for the image in
 * production: then both must be on approvedModels. `production` refuses the fake, as for other adapters.
 */
export function modelSettingProblems(
  settings: { AI_MODEL?: string; AI_FALLBACK_MODEL?: string },
  where: { online: boolean; production: boolean },
): { setting: "AI_MODEL" | "AI_FALLBACK_MODEL"; problem: string }[] {
  const problems: { setting: "AI_MODEL" | "AI_FALLBACK_MODEL"; problem: string }[] = [];
  for (const setting of ["AI_MODEL", "AI_FALLBACK_MODEL"] as const) {
    const value = settings[setting];
    if (value === undefined) continue;
    const parsed = parseModelSetting(value);
    if ("problem" in parsed) {
      problems.push({ setting, problem: parsed.problem });
      continue;
    }
    if (where.production && parsed.provider === FAKE_PROVIDER) problems.push({ setting, problem: `must not be ${FAKE_PROVIDER} in production` });
    else if (where.online && !approvedModels.includes(value)) problems.push({ setting, problem: "must be on approvedModels, which needs the 50 test conversations" });
  }
  if (settings.AI_FALLBACK_MODEL !== undefined) {
    if (settings.AI_MODEL === undefined) problems.push({ setting: "AI_FALLBACK_MODEL", problem: "is needed only with AI_MODEL" });
    else if (settings.AI_FALLBACK_MODEL === settings.AI_MODEL) problems.push({ setting: "AI_FALLBACK_MODEL", problem: "must be another model than AI_MODEL" });
  }
  return problems;
}
