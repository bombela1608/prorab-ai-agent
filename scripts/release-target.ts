// Where `npm run release` puts a version, and the rule of PILOT-I4: production refuses a version that has not passed on
// staging. Kept apart from scripts/release.ts so a test can give it the answers of AWS.
//
// We have no staging yet: it is paid and waits for the owner (#461). Until then the rule is off, and it is switched on
// with RELEASE_REQUIRE_STAGING=true once the staging stack exists. A release to staging is refused until then.

export const RELEASE_TARGETS = ["staging", "production"] as const;
export type ReleaseTarget = (typeof RELEASE_TARGETS)[number];

/** Without a target the release goes to production, as the release workflow calls it today. */
export const DEFAULT_TARGET: ReleaseTarget = "production";

/** Switches the rule on: production releases only a version that passed on staging. Off until staging exists. */
export const REQUIRE_STAGING_VARIABLE = "RELEASE_REQUIRE_STAGING";

/**
 * The stack of staging, a smaller copy from the same code (PILOT-I4, decided). Its output STAGING_VERSION_OUTPUT is the
 * image of the version that passed the tests there. The stack is not built yet (#461, waits for the owner).
 */
export const STAGING_STACK = "ProrabStaging";
export const STAGING_VERSION_OUTPUT = "PassedImageTag";

/** The target that the arguments name: `staging` or `production`, before or after the flags. Anything else is refused. */
export function releaseTargetOf(args: readonly string[]): ReleaseTarget {
  const words: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    // The value of --back is a commit, not a target.
    if (args[index] === "--back") index += 1;
    else if (!args[index].startsWith("--")) words.push(args[index]);
  }
  if (words.length === 0) return DEFAULT_TARGET;
  const [word] = words;
  if (words.length > 1 || !RELEASE_TARGETS.includes(word as ReleaseTarget)) {
    throw new Error(`Name one target: npm run release -- ${RELEASE_TARGETS.join("|")}. Got: ${words.join(" ")}.`);
  }
  return word as ReleaseTarget;
}

/** True if the variable switches the rule on. Only "true" does, so a typing error leaves today's releases as they are. */
export const stagingRequired = (value: string | undefined): boolean => value === "true";

/**
 * Why production must not get this version, or null if it may. `passedOnStaging` reads the image that passed on staging:
 * undefined when there is no staging stack. It is read only when the rule is on.
 */
export function productionRefusal(tag: string, required: boolean, passedOnStaging: () => string | undefined): string | null {
  if (!required) return null;
  const passed = passedOnStaging();
  if (passed === undefined) return `${REQUIRE_STAGING_VARIABLE} is on, but the stack ${STAGING_STACK} does not exist. Release to staging first: npm run release -- staging.`;
  if (passed !== tag) return `Version ${tag} has not passed on staging (staging has ${passed || "no version"}). Release it to staging first: npm run release -- staging.`;
  return null;
}

/** A release to staging is refused until its stack and its part of this script are built (#461, waits for the owner). */
export const STAGING_NOT_BUILT = `Staging is not built yet: the stack ${STAGING_STACK} waits for the owner (#461). Release to production: npm run release.`;
