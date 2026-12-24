import { config } from "@/platform/config";
import { createFakeLanguageModel } from "./fake";
import { createUnconnectedModel, type LanguageModel } from "./index";
import { FAKE_PROVIDER, parseModelSetting } from "./settings";

// The models that AI_MODEL and AI_FALLBACK_MODEL select. Changing a setting and restarting is enough to change the model
// (PILOT-B3, done when 3). OpenRouter and Bedrock answer not_connected until the owner adds their keys and access.

let current: { main: LanguageModel | null; fallback: LanguageModel | null } | undefined;

/** The model of one setting, or null without it. config() has checked the value already; `npm run ai:check` uses it too. */
export function modelOf(value: string | undefined, answersFile?: string): LanguageModel | null {
  if (value === undefined) return null;
  const parsed = parseModelSetting(value);
  if ("problem" in parsed) return null;
  return parsed.provider === FAKE_PROVIDER ? createFakeLanguageModel({ id: value, answersFile }) : createUnconnectedModel(value);
}

/** The first model and the fallback; null for a setting that is not set, and then conversations go to people. */
export function languageModels(): { main: LanguageModel | null; fallback: LanguageModel | null } {
  if (!current) {
    const settings = config();
    current = { main: modelOf(settings.AI_MODEL, settings.AI_FAKE_ANSWERS_FILE), fallback: modelOf(settings.AI_FALLBACK_MODEL) };
  }
  return current;
}
