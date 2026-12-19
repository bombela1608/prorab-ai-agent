import { isEnumType } from "graphql";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { fileStore } from "@/platform/files";
import type { FakeFileStore } from "@/platform/files/fake";
import { staffSchema } from "@/platform/graphql/staff/schema";
import { newId } from "@/platform/ids";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { ROLE_NAMES, roleKey, systemRoles, type RoleName } from "./index";

/** A fixed-offset zone where the hour is about 12 now. Etc/GMT-3 is three hours ahead of UTC: the sign is inverted. */
function zoneAtNoonNow(): string {
  const ahead = 12 - new Date().getUTCHours();
  return ahead === 0 ? "Etc/GMT" : `Etc/GMT${ahead > 0 ? "-" : "+"}${Math.abs(ahead)}`;
}

// MVP-B4, done when 4: each operation that takes a `subject`, called with each SubjectType and each role, reaches the
// record only when the role has the permissions of the type and the record is in its range. See "Subjects" in
// docs/api/README.md#graphql-conventions. The owner makes one record of each built type; "own" roles do not own them.
process.env.FILES_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const MINUTE_MS = 60_000;
const ALL_DAY = [{ from: "00:00", to: "24:00" }];
const ADDRESS = { line1: "1 Main St", city: "Seattle", region: "WA", postalCode: "98101", country: "US" };
const PRICE = 10_000;
const PDF = new TextEncoder().encode("%PDF-1.7\n%%EOF\n");

/** The read and manage permission of each type: those of the query that reads one, and of the mutation that saves one. */
const TYPE_PERMISSIONS: Record<string, { read: string; manage: string }> = {
  CUSTOMER: { read: "customer.read", manage: "customer.manage" },
  LEAD: { read: "lead.read", manage: "lead.manage" },
  SALES_ORDER: { read: "order.read", manage: "order.manage" },
  APPOINTMENT: { read: "schedule.read", manage: "schedule.manage" },
  INVOICE: { read: "invoice.read", manage: "invoice.manage" },
  PAYMENT: { read: "payment.read", manage: "payment.collect" },
};

const SUBJECT = "$subject: SubjectInput!";
/** Each subject operation: its permission, the types it serves, whether it changes the record, and how it is called. */
const OPERATIONS: { name: string; permission: string; types: string[]; changes: boolean; reached: (login: TestLogin, subject: { type: string; id: string }) => Promise<boolean> }[] = [
  {
    name: "history",
    permission: "history.read",
    types: ["LEAD", "SALES_ORDER", "APPOINTMENT", "INVOICE", "PAYMENT"],
    changes: false,
    reached: async (login, subject) => ((await run(`query(${SUBJECT}) { history(subject: $subject) { nodes { id } } }`, { subject }, login)).data?.history.nodes.length ?? 0) > 0,
  },
  {
    name: "notes",
    permission: "note.read",
    types: ["LEAD", "CUSTOMER", "SALES_ORDER"],
    changes: false,
    reached: async (login, subject) => ((await run(`query(${SUBJECT}) { notes(subject: $subject) { totalCount } }`, { subject }, login)).data?.notes.totalCount ?? 0) > 0,
  },
  {
    name: "attachments",
    permission: "file.read",
    types: ["CUSTOMER", "LEAD", "SALES_ORDER", "APPOINTMENT", "INVOICE"],
    changes: false,
    reached: async (login, subject) => ((await run(`query(${SUBJECT}) { attachments(subject: $subject) { totalCount } }`, { subject }, login)).data?.attachments.totalCount ?? 0) > 0,
  },
  {
    name: "noteAdd",
    permission: "note.manage",
    types: ["LEAD", "CUSTOMER", "SALES_ORDER"],
    changes: true,
    reached: async (login, subject) => {
      const answer = await run(`mutation(${SUBJECT}, $body: String!) { noteAdd(subject: $subject, body: $body) { note { id } errors { code } } }`, { subject, body: "Seen" }, login);
      return answer.data?.noteAdd.note != null;
    },
  },
  {
    name: "attachmentAdd",
    permission: "file.manage",
    types: ["CUSTOMER", "LEAD", "SALES_ORDER", "APPOINTMENT", "INVOICE"],
    changes: true,
    reached: async (login, subject) => {
      const fileId = await upload(login);
      if (!fileId) return false;
      const answer = await run(
        `mutation(${SUBJECT}, $fileId: ID!) { attachmentAdd(subject: $subject, fileId: $fileId, visibility: INTERNAL) { attachment { id } errors { code } } }`,
        { subject, fileId },
        login,
      );
      return answer.data?.attachmentAdd.attachment != null;
    },
  },
];

let company: { id: string; slug: string };
let founder: TestLogin;
const logins = new Map<RoleName, TestLogin>();
const records = new Map<string, string>();
const run = (query: string, variables: Record<string, unknown>, login: TestLogin = founder) => staff(company.slug, login.cookie, query, variables);
const usd = (amount: number) => ({ amount: String(amount), currency: "USD" });

/** Uploads a small PDF as the person, or returns null if they may not upload. */
async function upload(login: TestLogin): Promise<string | null> {
  const answer = await run("mutation($size: BigInt!) { uploadCreate(name: \"a.pdf\", mimeType: \"application/pdf\", size: $size) { uploadTicket { fileId uploadUrl headers } } }", { size: String(PDF.length) }, login);
  const ticket = answer.data?.uploadCreate.uploadTicket;
  if (!ticket) return null;
  expect((await (fileStore() as FakeFileStore).fetch(ticket.uploadUrl, { method: "PUT", body: PDF, headers: ticket.headers })).status).toBe(200);
  return ticket.fileId;
}

/** Runs a change as the founder and returns the named record of its payload. */
async function change(query: string, variables: Record<string, unknown>, field: string, record: string) {
  const answer = await run(query, variables);
  expect(answer.data?.[field].errors).toEqual([]);
  return answer.data![field][record];
}

beforeAll(async () => {
  founder = await createLogin(owner, "Olivia Owner");
  company = await createStaffCompany(owner, founder);
  logins.set("Owner", founder);
  for (const name of ROLE_NAMES.filter((role) => role !== "Owner")) {
    const login = await createLogin(owner, `${name} Person`);
    await addMember(owner, company.id, login, roleKey(name));
    logins.set(name, login);
  }

  const locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: company.id } })).id;
  const weekly = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((day) => [day, ALL_DAY]));
  // The visit below starts in a minute and lasts an hour. A zone where it is about noon now keeps it on one day: in the
  // last hour before midnight it would end on the next day, outside the hours of its first day.
  await owner.location.update({ where: { id: locationId }, data: { address: ADDRESS, businessHours: { weekly, exceptions: [] }, timeZone: zoneAtNoonNow() } });
  const service = await change("mutation($input: CatalogItemInput!) { catalogItemSave(input: $input) { catalogItem { id } errors { code } } }", {
    input: { kind: "SERVICE", name: "Check", unit: "visit", durationMinutes: 60, price: usd(PRICE) },
  }, "catalogItemSave", "catalogItem");
  const customer = await change("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code } } }", { input: { kind: "PERSON", displayName: "Rita Record" } }, "customerSave", "customer");
  records.set("CUSTOMER", customer.id);
  const sourceId = (await run("{ leadSources { id } }", {})).data!.leadSources[0].id;
  const lead = await change("mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } errors { code } } }", { input: { sourceId, contactName: "Lee Record" } }, "leadSave", "lead");
  records.set("LEAD", lead.id);
  const order = await change("mutation($input: SalesOrderInput!) { orderCreate(input: $input) { salesOrder { id } errors { code } } }", {
    input: { customerId: customer.id, locationId, lines: [{ catalogItemId: service.id, quantity: "1", fulfilment: "APPOINTMENT" }] },
  }, "orderCreate", "salesOrder");
  records.set("SALES_ORDER", order.id);
  const employeeId = newId();
  await owner.employee.create({ data: { id: employeeId, tenantId: company.id, fullName: "Will Worker" } });
  const startsAt = new Date(Date.now() + MINUTE_MS);
  const visit = await change("mutation($input: AppointmentInput!) { appointmentHold(input: $input) { appointment { id } errors { code } } }", {
    input: { kind: "ON_PREMISES", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 60 * MINUTE_MS).toISOString(), locationId, employeeIds: [employeeId], orderId: order.id },
  }, "appointmentHold", "appointment");
  records.set("APPOINTMENT", visit.id);
  await change("mutation($id: ID!) { orderConfirm(id: $id) { salesOrder { id } errors { code } } }", { id: order.id }, "orderConfirm", "salesOrder");
  for (const step of ["appointmentStart", "appointmentFinish"]) {
    await change(`mutation($id: ID!, $at: DateTime!) { ${step}(id: $id, occurredAt: $at) { appointment { id } errors { code } } }`, { id: visit.id, at: new Date().toISOString() }, step, "appointment");
  }
  const invoiceId = (await run("query($id: ID!) { order(id: $id) { invoices { id } } }", { id: order.id })).data!.order.invoices[0].id;
  records.set("INVOICE", invoiceId);
  await change("mutation($id: ID!) { invoiceIssue(id: $id) { invoice { id } errors { code } } }", { id: invoiceId }, "invoiceIssue", "invoice");
  const payment = await change("mutation($input: OfflinePaymentInput!) { paymentRecordOffline(input: $input) { payment { id } errors { code } } }", {
    input: { customerId: customer.id, method: "CASH", amount: usd(PRICE), allocations: [{ invoiceId, amount: usd(PRICE) }] },
  }, "paymentRecordOffline", "payment");
  records.set("PAYMENT", payment.id);

  // Something to find for the queries: a note and a file on each record that has them.
  for (const type of ["LEAD", "CUSTOMER", "SALES_ORDER"]) expect(await OPERATIONS.find((entry) => entry.name === "noteAdd")!.reached(founder, { type, id: records.get(type)! })).toBe(true);
  for (const type of ["CUSTOMER", "LEAD", "SALES_ORDER", "APPOINTMENT", "INVOICE"]) {
    expect(await OPERATIONS.find((entry) => entry.name === "attachmentAdd")!.reached(founder, { type, id: records.get(type)! })).toBe(true);
  }
}, 120_000);

afterAll(() => owner.$disconnect());

describe("each operation with a subject, with each subject type and each role", () => {
  it("reaches the record exactly when the role has the permissions of the type, with the range all", { timeout: 300_000 }, async () => {
    const subjectType = staffSchema.getType("SubjectType");
    if (!isEnumType(subjectType)) throw new Error("The schema has no enum SubjectType.");
    const types = subjectType.getValues().map((value) => value.name);
    const table = systemRoles();
    const differences: string[] = [];
    for (const role of ROLE_NAMES) {
      const granted = (permission: string) => table[role].some((entry) => entry.permission === permission && entry.scope === "ALL");
      const has = (permission: string) => table[role].some((entry) => entry.permission === permission);
      for (const operation of OPERATIONS) {
        for (const type of types) {
          const kind = TYPE_PERMISSIONS[type];
          const expected = has(operation.permission) && operation.types.includes(type) && kind !== undefined && granted(operation.changes ? kind.manage : kind.read) && granted(kind.read);
          const reached = await operation.reached(logins.get(role)!, { type, id: records.get(type) ?? newId() });
          if (reached !== expected) differences.push(`${operation.name}(${type}) as ${role}: ${reached ? "reached" : "not reached"}`);
        }
      }
    }
    expect(differences).toEqual([]);
  });
});
