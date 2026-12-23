import { isDemoCompany } from "@/platform/demo";
import { log } from "@/platform/log";
import type { LanguageModel } from "./index";
import { languageModels } from "./select";

// The models that one company may use. A copy of the demo company uses none, so a visitor of the demo never reaches a
// paid provider (PILOT-B11): its conversations go to people, as with the assistant switched off.

const NO_MODELS = { main: null, fallback: null } as const;

/** The models of AI_MODEL and AI_FALLBACK_MODEL, or none for a copy of the demo company. Cost: isDemoCompany. */
export async function companyModels(tenantId: string): Promise<{ main: LanguageModel | null; fallback: LanguageModel | null }> {
  if (await isDemoCompany(tenantId)) {
    log.info("AI of a demo company has no model; the conversation goes to people", { tenantId });
    return NO_MODELS;
  }
  return languageModels();
}
