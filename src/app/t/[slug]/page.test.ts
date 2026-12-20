import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToReadableStream } from "react-dom/server";

// Review of #469: the numbers of the dashboard are extra. If their operation fails, the start page still shows today's
// visits, and the error is reported.

const reported: unknown[] = [];

vi.mock("./shell-data", () => ({
  staffOf: async () => ({ slug: "alpha", session: { requestId: "request", tenantId: "tenant", can: () => true } }),
  shellOf: async () => ({ me: { role: { key: "owner", permissions: ["report.read", "schedule.read", "order.read", "lead.read", "tenant.manage"].map((permission) => ({ permission })) } } }),
}));
vi.mock("@/platform/error-reporter", () => ({ errorReporter: () => ({ report: (error: unknown) => void reported.push(error) }) }));
vi.mock("@/platform/pages", () => ({
  runOperation: async (_context: unknown, document: { definitions: { name?: { value: string } }[] }) => {
    const name = document.definitions[0].name?.value;
    if (name === "Start") return { tenant: { timeZone: "UTC" }, onboarding: [], settings: [{ key: "onboarding.closed", value: true }] };
    if (name === "Today") return { appointments: { totalCount: 0, nodes: [] } };
    throw new Error("The numbers failed");
  },
}));

/** The whole page as HTML, once every block has loaded. The blocks stream in, each in its own Suspense. */
async function html(node: ReactNode): Promise<string> {
  const stream = await renderToReadableStream(node);
  await stream.allReady;
  return new Response(stream).text();
}

describe("the start page", () => {
  it("shows today's visits when the numbers fail, and reports the error", async () => {
    const { default: CompanyStart } = await import("./page");
    const page = await html(await CompanyStart({ params: Promise.resolve({ slug: "alpha" }) }));
    expect(page).toContain("No visits today");
    expect(page).not.toContain("Revenue");
    // PILOT-F7 D1: the blocks that need the numbers show their error with Try again; the header keeps its links.
    expect(page).toContain("This month could not be loaded.");
    expect(page).toContain("Needs attention could not be loaded.");
    expect(page).toContain("Try again");
    expect(page).toContain("Open calendar");
    expect(reported).toHaveLength(1);
  });
});
