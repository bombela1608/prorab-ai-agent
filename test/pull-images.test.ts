import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pullWithRetry, PULL_ATTEMPTS, TEST_IMAGES } from "../scripts/pull-images";

// #339: anonymous Docker Hub pulls fail in CI with "unauthorized", so every image comes from a registry without login,
// is pulled before the tests, and a failed pull is tried again.
const compose = readFileSync("compose.yaml", "utf8");
const composeImages = [...compose.matchAll(/^\s+image: (\S+)$/gm)].map((match) => match[1]);
const NO_LOGIN_REGISTRIES = ["mirror.gcr.io/", "ghcr.io/"];

describe("test images", () => {
  it("come from registries that need no login, with an exact tag", () => {
    for (const image of [...TEST_IMAGES, ...composeImages]) {
      expect(NO_LOGIN_REGISTRIES.some((registry) => image.startsWith(registry)), image).toBe(true);
      expect(image, image).toMatch(/:[^:/]*\d[^:/]*$/);
      expect(image, image).not.toMatch(/:latest$/);
    }
  });

  it("are the images compose.yaml starts, so tests and `npm run dev` use the same versions", () => {
    for (const image of TEST_IMAGES.filter((image) => !image.includes("/testcontainers/"))) {
      expect(composeImages).toContain(image);
    }
  });

  it("are tried again after a failed pull", async () => {
    let calls = 0;
    const waits: number[] = [];
    const attempt = await pullWithRetry(
      "ghcr.io/example/image:1.0.0",
      () => {
        calls++;
        if (calls < 3) throw new Error("unauthorized: authentication required");
      },
      async (ms) => waits.push(ms),
    );
    expect(attempt).toBe(3);
    expect(waits).toEqual([5_000, 10_000]);
  });

  it("fail with the last error once every attempt failed", async () => {
    let calls = 0;
    const pull = () => {
      calls++;
      throw new Error(`failure ${calls}`);
    };
    await expect(pullWithRetry("ghcr.io/example/image:1.0.0", pull, async () => {})).rejects.toThrow(`failure ${PULL_ATTEMPTS}`);
    expect(calls).toBe(PULL_ATTEMPTS);
  });
});
