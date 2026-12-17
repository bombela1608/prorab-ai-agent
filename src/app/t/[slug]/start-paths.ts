// The pages of the steps on the start page. A step page reached from there has `?from=start`, and leads back.

/** The steps of the setup, in their order, with the path of each page within the company. */
export const STEP_PATHS = {
  location: "/settings/locations",
  services: "/services",
  tax: "/settings/tax",
  team: "/team/employees",
} as const;

export type StepKey = keyof typeof STEP_PATHS;

/** The URL parameter and value that mark a page opened from the start page. */
export const FROM_PARAM = "from";
export const FROM_START = "start";

export function isStepKey(key: string): key is StepKey {
  return Object.hasOwn(STEP_PATHS, key);
}
