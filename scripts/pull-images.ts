// Pulls every container image the checks and tests start, before they start, and tries each pull again if the
// registry fails for a moment (#339). Testcontainers then finds the images on the machine and pulls nothing.
import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { IMAGES, RYUK_IMAGE } from "../test/containers";

/** Every image `npm run check`, `npm test` and `docker compose up` (without profiles) need. */
export const TEST_IMAGES = [...Object.values(IMAGES), RYUK_IMAGE];

export const PULL_ATTEMPTS = 5;

/** Runs `pull` until it succeeds, at most `attempts` times, waiting longer after each failure. Throws the last error. */
export async function pullWithRetry(
  image: string,
  pull: (image: string) => void,
  wait: (ms: number) => Promise<unknown> = sleep,
  attempts = PULL_ATTEMPTS,
): Promise<number> {
  for (let attempt = 1; ; attempt++) {
    try {
      pull(image);
      return attempt;
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`Pull of ${image} failed (attempt ${attempt} of ${attempts}), trying again.`);
      await wait(5_000 * attempt);
    }
  }
}

function dockerPull(image: string) {
  execFileSync("docker", ["pull", "--quiet", image], { stdio: "inherit" });
}

async function main() {
  for (const image of TEST_IMAGES) await pullWithRetry(image, dockerPull);
}

if (process.argv[1]?.endsWith("pull-images.ts")) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
