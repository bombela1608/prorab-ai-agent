import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_RECORDS } from "@/modules/demo/records";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";

// PILOT-F11: the mock demo company has the records of the tour, with the numbers and customers of the server's script,
// and demoRecords gives their ids only there.

async function run<Data>(slug: string, query: string, variables: Record<string, unknown> = {}) {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession(slug, "Owner"), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

type Ids = { order: string; quote: string; invoice: string; conversation: string; visit: string; customer: string };
const IDS = "{ demoRecords { order quote invoice conversation visit customer } }";

beforeEach(() => resetMock());

describe("the records of the tour in the mock", () => {
  it("are in the demo company with the numbers and customers of the script", async () => {
    const ids = (await run<{ demoRecords: Ids | null }>("demo", IDS)).demoRecords!;
    const records = await run<{
      order: { number: string; status: string; customer: { displayName: string } };
      quote: { number: string; status: string; customer: { displayName: string } };
      invoice: { number: string; customer: { displayName: string } };
      conversation: { customer: { displayName: string } | null };
    }>(
      "demo",
      `query($order: ID!, $quote: ID!, $invoice: ID!, $conversation: ID!) {
        order(id: $order) { number status customer { displayName } }
        quote(id: $quote) { number status customer { displayName } }
        invoice(id: $invoice) { number customer { displayName } }
        conversation(id: $conversation) { customer { displayName } }
      }`,
      { order: ids.order, quote: ids.quote, invoice: ids.invoice, conversation: ids.conversation },
    );
    expect([records.order.number, records.order.customer.displayName]).toEqual([DEMO_RECORDS.order.number, "Maria Perez"]);
    expect([records.quote.number, records.quote.status, records.quote.customer.displayName]).toEqual([DEMO_RECORDS.quote.number, "PENDING_APPROVAL", "Hill Cafe"]);
    expect([records.invoice.number, records.invoice.customer.displayName]).toEqual([DEMO_RECORDS.invoice.number, "Maria Perez"]);
    expect(records.conversation.customer?.displayName).toBe("Maria Perez");
    const { customer } = await run<{ customer: { displayName: string } }>("demo", "query($id: ID!) { customer(id: $id) { displayName } }", { id: ids.customer });
    expect(customer.displayName).toBe("Maria Perez");
    // The phone tour opens the visit of the order, one of Dina Roy's.
    const { appointment } = await run<{ appointment: { order: { id: string }; assignees: { fullName: string }[] } }>(
      "demo",
      "query($id: ID!) { appointment(id: $id) { order { id } assignees { fullName } } }",
      { id: ids.visit },
    );
    expect(appointment.order.id).toBe(ids.order);
    expect(appointment.assignees.map((employee) => employee.fullName)).toContain("Dina Roy");
  });

  it("are null in a company that is not the demo", async () => {
    expect((await run<{ demoRecords: Ids | null }>("alpha", IDS)).demoRecords).toBeNull();
  });

  it("leave the list Getting started closed in the demo, as the script does, so the start page shows the numbers", async () => {
    const closed = (slug: string) =>
      run<{ settings: { key: string; value: unknown }[] }>(slug, "{ settings { key value } }").then((data) => data.settings.find((setting) => setting.key === "onboarding.closed")?.value);
    expect(await closed("demo")).toBe(true);
    expect(await closed("alpha")).toBe(false);
  });
});
