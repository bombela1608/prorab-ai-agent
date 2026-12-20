import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// #399: the image started the application with `npm start`. ECS sent SIGTERM to npm, which ended Next.js by the
// signal instead of letting it close its server. The command must start node itself, after the entrypoint's `exec`.
describe("the image", () => {
  it("starts the application with node itself, so SIGTERM reaches Next.js", () => {
    const command = /^CMD (.+)$/m.exec(readFileSync("Dockerfile", "utf8"))?.[1];
    expect(JSON.parse(command ?? "null")).toEqual(["node", "node_modules/next/dist/bin/next", "start"]);
  });

  it("replaces the entrypoint by the command, so no shell stays in between", () => {
    expect(readFileSync("docker/entrypoint.sh", "utf8").trimEnd().split("\n").at(-1)).toBe('exec "$@"');
  });
});
