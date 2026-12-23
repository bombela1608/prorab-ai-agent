import { describe, expect, it } from "vitest";
import { tourCheck, tourNextMissing, tourStepMissing } from "../e2e/tour";

const STEPS = ["dashboard-numbers", "conversation", "lead-stages"];

describe("tour step messages", () => {
  it("name the step, its data-tour and the page the tour stood on", () => {
    expect(tourStepMissing("office", 1, STEPS, "http://localhost:3000/t/demo/inbox?x=1")).toBe(
      'office tour step 2 of 3: no element [data-tour="conversation"] on /t/demo/inbox',
    );
  });

  it("say which step's box had no button Next", () => {
    expect(tourNextMissing("office", 0, STEPS, "http://localhost:3000/t/demo")).toBe(
      "office tour step 1 of 3 (dashboard-numbers): its box has no button Next on /t/demo",
    );
  });

  it("are built after the wait, so they name the page the test was on when it gave up", async () => {
    let url = "http://localhost:3000/t/demo";
    const check = new Promise<void>((_, reject) => setTimeout(() => {
      url = "http://localhost:3000/t/demo/calendar";
      reject(new Error("Timed out 10000ms waiting for expect(locator).toBeVisible()"));
    }, 5));
    await expect(tourCheck(check, () => tourStepMissing("office", 0, STEPS, url))).rejects.toThrow(
      'office tour step 1 of 3: no element [data-tour="dashboard-numbers"] on /t/demo/calendar\nTimed out 10000ms',
    );
  });

  it("let a check that passes through", async () => {
    await expect(tourCheck(Promise.resolve(), () => "never")).resolves.toBeUndefined();
  });
});
