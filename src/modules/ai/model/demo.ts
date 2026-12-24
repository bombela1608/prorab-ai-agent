import { createFakeLanguageModel, type FakeLanguageModel } from "./fake";

// The model of a copy of the demo company while it is built (PILOT-B11): the script writes what AI answers, so a copy
// shows AI at work without a provider. A demo company has no model outside its build.

/** The model that a run of the demo stores. */
const DEMO_MODEL_ID = "fake:demo";
/** What one answer of AI costs in the demo: about what a short answer of the start model costs (docs/tech-stack.md). */
export const DEMO_ANSWER_COST_USD = 0.0004;

const models = new Map<string, FakeLanguageModel>();

/** The model of a copy during its build, made on the first call. */
export function demoModel(tenantId: string): FakeLanguageModel {
  let model = models.get(tenantId);
  if (!model) {
    model = createFakeLanguageModel({ id: DEMO_MODEL_ID, costUsd: DEMO_ANSWER_COST_USD });
    models.set(tenantId, model);
  }
  return model;
}

/**
 * The model of a copy in its build, with `written` true when the script wrote an answer for the next run; without one
 * the conversation goes to people, as with the assistant switched off. Null outside a build.
 */
export function demoModelOf(tenantId: string): { model: FakeLanguageModel; written: boolean } | null {
  const model = models.get(tenantId);
  return model ? { model, written: model.pending() > 0 } : null;
}

/** Forgets the model of a copy at the end of its build. */
export function forgetDemoModel(tenantId: string): void {
  models.delete(tenantId);
}
