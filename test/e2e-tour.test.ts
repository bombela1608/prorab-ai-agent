import { describe, expect, it } from "vitest";
import { tourNextMissing, tourStepMissing } from "../e2e/tour";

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
});
