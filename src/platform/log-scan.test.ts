import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { createLogErrorReporter } from "@/platform/error-reporter/log";
import { AppError } from "@/platform/errors";
import { eventBus } from "@/platform/events";
import { log } from "@/platform/log";
import { captureLogs, findSecrets, type Secret } from "../../test/log-scan";
import { createLogin, createStaffCompany, staff, type TestLogin } from "../../test/staff";

// PILOT-I4 (#461): the log never holds the text of messages and notes, names, phones, emails or tokens. CloudWatch keeps
// the log for everyone who can read it, so these stay in the database only. The test runs the paths that write to the
// log with personal data in their input, also refusals, errors and the events that follow, and searches every line.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const CUSTOMER_NAME = "Ingeborg Vasquez-Tran";
const PHONE = "+13125550187";
const EMAIL = "ingeborg.vt@mailbox.example";
const NOTE = "The gate code is 4417 and the dog is called Brutus";
const LINK_TOKEN = "eyJxdW90ZSI6InNlY3JldCJ9.c2lnbmF0dXJlLW9mLWxpbms";

const CUSTOMER = `mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } errors { code reason message } } }`;
const NOTE_ADD = `mutation($subject: SubjectInput!, $body: String!) { noteAdd(subject: $subject, body: $body) { note { id } errors { code } } }`;

let founder: TestLogin;
let company: { id: string; slug: string };
let lines: string[] = [];
let stop: () => void = () => undefined;
let level: string | undefined;

beforeAll(async () => {
  // Every level, so a debug line with personal data is found too.
  level = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = "debug";
  ({ lines, stop } = captureLogs());
  founder = await createLogin(owner, "Quintessa Marlowe");
  company = await createStaffCompany(owner, founder);
});

afterAll(async () => {
  stop();
  if (level === undefined) delete process.env.LOG_LEVEL;
  else process.env.LOG_LEVEL = level;
  await owner.$disconnect();
});

describe("the log", () => {
  it("holds no personal data or token after work with customers, refusals, errors and events", async () => {
    const run = (query: string, variables: Record<string, unknown>) => staff(company.slug, founder.cookie, query, variables);
    const input = {
      kind: "PERSON",
      displayName: CUSTOMER_NAME,
      contacts: [
        { kind: "PHONE", value: PHONE, isPrimary: true },
        { kind: "EMAIL", value: EMAIL },
      ],
    };
    const saved = await run(CUSTOMER, { input });
    const customerId = saved.data!.customerSave.customer.id as string;
    // The same phone and email again: refused, and the refusal names the other customer.
    expect((await run(CUSTOMER, { input })).data!.customerSave.errors.length).toBeGreaterThan(0);
    expect((await run(NOTE_ADD, { subject: { type: "CUSTOMER", id: customerId }, body: NOTE })).data!.noteAdd.errors).toEqual([]);
    // A query that does not fit the schema, with the name in it, and a request with a wrong session.
    expect((await run(`{ customers(filter: { search: "${CUSTOMER_NAME}" }) { nodes { birthday } } }`, {})).errors).toBeDefined();
    expect((await staff(company.slug, `${founder.cookie}x`, CUSTOMER, { input })).errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");

    // The events of these changes, with their handlers.
    await eventBus().deliver(new Date(), { tenantId: company.id });

    // A defect whose cause, from another service, repeats an email address; and a link path in a line.
    createLogErrorReporter({ version: "test" }).report(new AppError("INTERNAL", "Sending failed", { cause: new Error(`Mailbox ${EMAIL} is full`) }), { tenantId: company.id });
    log.info("Link opened", { path: `/q/${LINK_TOKEN}` });

    const secrets: Secret[] = [
      { label: "name of the customer", value: CUSTOMER_NAME },
      { label: "phone of the customer", value: PHONE },
      { label: "phone without its country code", value: PHONE.slice(2) },
      { label: "email of the customer", value: EMAIL },
      { label: "text of the note", value: NOTE },
      { label: "part of the text of the note", value: "Brutus" },
      { label: "name of the founder", value: founder.fullName },
      { label: "email of the founder", value: founder.email },
      { label: "session token", value: founder.cookie },
      { label: "link token", value: LINK_TOKEN },
    ];
    // The search found lines at all, so an empty capture cannot pass.
    expect(lines.some((line) => line.includes("Error reported"))).toBe(true);
    expect(lines.some((line) => line.includes("/q/[token]"))).toBe(true);
    expect(findSecrets(lines, secrets)).toEqual([]);
  });
});
