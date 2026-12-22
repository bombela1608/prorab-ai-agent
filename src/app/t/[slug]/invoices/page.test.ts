import { afterEach, describe, expect, it, vi } from "vitest";

// #359, item 8: the page runs its two operations at the same time when the address names the view.

const started: string[] = [];
let finish: () => void = () => undefined;

vi.mock("@/platform/pages", () => ({
  requireStaff: async () => ({ slug: "alpha", session: { can: () => true } }),
  runOperation: (_context: unknown, document: { definitions: { name?: { value: string } }[] }) => {
    const name = document.definitions[0].name?.value ?? "";
    started.push(name);
    const data =
      name === "DashboardLocations"
        ? { me: { locations: [] }, locations: { nodes: [] } }
        : name === "InvoiceCounts"
        ? { overdue: { totalCount: 0 }, open: { totalCount: 0 }, drafts: { totalCount: 0 }, tenant: { timeZone: "UTC" }, locations: { nodes: [] } }
        : { invoices: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null }, totalCount: 0 } };
    return new Promise((resolve) => {
      const previous = finish;
      finish = () => {
        previous();
        resolve(data);
      };
    });
  },
}));

afterEach(() => {
  started.length = 0;
  finish = () => undefined;
});

/** Opens the page and lets every operation answer once nothing new starts. Returns the operations started before. */
async function open(view: string | undefined) {
  const { default: InvoicesPage } = await import("./page");
  const page = InvoicesPage({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve(view ? { view } : {}) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const beforeAnswers = [...started];
  finish();
  await new Promise((resolve) => setTimeout(resolve, 0));
  finish();
  await page;
  return beforeAnswers;
}

describe("the invoices page", () => {
  it("asks for the counts and the named view at the same time", async () => {
    expect(await open("paid")).toEqual(["DashboardLocations", "InvoiceCounts", "Invoices"]);
  });

  it("asks for the list after the counts when they choose the view", async () => {
    expect(await open(undefined)).toEqual(["DashboardLocations", "InvoiceCounts"]);
    expect(started).toEqual(["DashboardLocations", "InvoiceCounts", "Invoices"]);
  });
});
