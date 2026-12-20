import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { watchWidget, type WidgetTools } from "../scripts/build-widget";

// #146: `npm run dev` builds the chat widget once before it watches it, so /widget.js and /frame exist when the app
// starts, and a watcher that stops ends the script, so `concurrently --kill-others` stops the rest.

function fakeTools() {
  const steps: string[] = [];
  const watchers = new Map<string, EventEmitter>();
  const exits: number[] = [];
  const tools: WidgetTools = {
    build: (part) => steps.push(`build ${part}`),
    watch: (part) => {
      steps.push(`watch ${part}`);
      const watcher = new EventEmitter();
      watchers.set(part, watcher);
      return watcher;
    },
    exit: (code) => exits.push(code),
  };
  return { tools, steps, watchers, exits };
}

describe("the widget in dev", () => {
  it("builds both parts before it starts the watchers", () => {
    const { tools, steps } = fakeTools();
    watchWidget(tools);
    expect(steps).toEqual(["build loader", "build frame", "watch loader", "watch frame"]);
  });

  it("ends with an error when a watcher stops or cannot start", () => {
    const stopped = fakeTools();
    watchWidget(stopped.tools);
    stopped.watchers.get("frame")!.emit("exit", 1, null);
    expect(stopped.exits).toEqual([1]);

    const failed = fakeTools();
    watchWidget(failed.tools);
    failed.watchers.get("loader")!.emit("error", new Error("spawn npx ENOENT"));
    expect(failed.exits).toEqual([1]);
  });
});
