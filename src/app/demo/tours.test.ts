import { describe, expect, it, vi } from "vitest";
import { tourOfPermissions } from "@/app/t/[slug]/demo-tour-choice";
import { DEMO_BANNER_TARGET } from "@/ui/demo-tour-events";
import { LEFT_OUT_STEPS, OFFICE_TOUR, PHONE_TOUR, demoTourSteps, type DemoRecordIds } from "./tours";

const IDS: DemoRecordIds = { order: "o/1", quote: "q1", invoice: "i1", conversation: "c1", visit: "v1", customer: "m1" };

describe("demoTourSteps", () => {
  it("opens the records of the tour in the demo company, by their ids", () => {
    const paths = demoTourSteps("office", IDS, undefined).map((step) => step.path);
    expect(paths).toEqual([
      "/t/demo",
      "/t/demo/inbox/c1",
      "/t/demo/leads",
      "/t/demo/quotes/q1",
      "/t/demo/orders/o%2F1",
      "/t/demo/calendar",
      "/t/demo/invoices/i1",
      "/t/demo/payments",
      "/t/demo/customers/m1",
      undefined,
    ]);
    expect(demoTourSteps("phone", IDS, undefined).map((step) => step.path)).toEqual(["/t/demo/work", "/t/demo/work/v1", "/t/demo/work/v1", "/t/demo/work/v1", undefined]);
  });

  it("gives every step its own title and text, and the last step the action and the demo banner", () => {
    const action = { label: "Take the phone tour", onClick: vi.fn() };
    for (const name of ["office", "phone"] as const) {
      const steps = demoTourSteps(name, IDS, action);
      expect(new Set(steps.map((step) => step.title)).size).toBe(steps.length);
      expect(steps.every((step) => step.title && step.body && !step.title.startsWith("tour."))).toBe(true);
      expect(steps.at(-1)).toMatchObject({ target: DEMO_BANNER_TARGET, action });
      expect(steps.slice(0, -1).some((step) => step.action)).toBe(false);
    }
  });

  it("lists the steps of the table that are left out, and the office tour has the rest", () => {
    expect(LEFT_OUT_STEPS.map((step) => step.number)).toEqual([7, 11]);
    expect(OFFICE_TOUR).toHaveLength(12 - LEFT_OUT_STEPS.length);
    expect(PHONE_TOUR).toHaveLength(5);
  });
});

describe("tourOfPermissions", () => {
  it("gives the office tour to the owner, the phone tour to the specialist and none to others", () => {
    expect(tourOfPermissions(new Set(["report.read", "work.perform"]))).toBe("office");
    expect(tourOfPermissions(new Set(["invoice.read", "work.perform"]))).toBe("phone");
    expect(tourOfPermissions(new Set(["tenant.read"]))).toBeNull();
  });
});
