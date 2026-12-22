import { afterEach, describe, expect, it, vi } from "vitest";

// #359, item 8: the page runs its two operations at the same time when the address names the view.

const started: string[] = [];
const variablesOf: Record<string, unknown> = {};
const SOUTH = "01960000-0000-7000-8000-0000000f0000";
let finish: () => void = () => undefined;

vi.mock("@/platform/pages", () => ({
  requireStaff: async () => ({ slug: "alpha", session: { can: () => true } }),
  runOperation: (_context: unknown, document: { definitions: { name?: { value: string } }[] }, variables: unknown) => {
    const name = document.definitions[0].name?.value ?? "";
    started.push(name);
    variablesOf[name] = variables;
    const data =
      name === "DashboardLocations"
        ? { me: { locations: [{ id: SOUTH }] }, locations: { nodes: [{ id: SOUTH, name: "South", archivedAt: null }] } }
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
  for (const name of Object.keys(variablesOf)) delete variablesOf[name];
  finish = () => undefined;
});

/** Opens the page and lets every operation answer once nothing new starts. Returns the operations started before. */
async function open(view: string | undefined, location?: string) {
  const { default: InvoicesPage } = await import("./page");
  const page = InvoicesPage({ params: Promise.resolve({ slug: "alpha" }), searchParams: Promise.resolve({ ...(view ? { view } : {}), ...(location ? { location } : {}) }) });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const beforeAnswers = [...started];
  // Each round of answers lets the page start the next operations, which wait for the next round.
  for (let round = 0; round < 4; round += 1) {
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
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

  it("counts the tabs of the location of the list, so the counts agree with it (#433)", async () => {
    expect(await open("open", SOUTH)).toEqual(["DashboardLocations", "InvoiceCounts", "Invoices"]);
    expect(variablesOf.InvoiceCounts).toEqual({ locationId: SOUTH });
    expect(variablesOf.Invoices).toMatchObject({ locationId: SOUTH });
  });

  it("asks again without a location that is not the person's own", async () => {
    const other = "01960000-0000-7000-8000-0000000f0099";
    await open("open", other);
    expect(started).toEqual(["DashboardLocations", "InvoiceCounts", "Invoices", "InvoiceCounts", "Invoices"]);
    expect(variablesOf.InvoiceCounts).toEqual({ locationId: null });
  });
});
