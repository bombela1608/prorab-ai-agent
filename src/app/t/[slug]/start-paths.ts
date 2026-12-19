// The steps on the start page. Their order and pages come from `onboarding` (src/modules/company/onboarding.ts); the
// keys here only choose their texts. A step page reached from there has `?from=start`, and leads back.

/** The keys of the steps that have texts in the message file. */
const STEP_KEYS = ["location", "services", "tax", "team"] as const;

export type StepKey = (typeof STEP_KEYS)[number];

/** The URL parameter and value that mark a page opened from the start page. */
export const FROM_PARAM = "from";
export const FROM_START = "start";

export function isStepKey(key: string): key is StepKey {
  return (STEP_KEYS as readonly string[]).includes(key);
}
