import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createDatabase } from "@/platform/db";
import type { DomainEvent } from "@/platform/events";
import { fileStore } from "@/platform/files";
import type { FakeFileStore } from "@/platform/files/fake";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../../test/staff";
import { IMPORT_STARTED } from "./commands";
import { closeStuckImports, IMPORT_STUCK_MS, processImport } from "./job";
import { IMPORT_MAX_ROWS } from "./parse";

// PILOT-B9, the import of customers, through the staff GraphQL endpoint as the import page will use it. Files are the
// fake in memory; the worker is played by giving the event of each import to processImport.
process.env.FILES_ADAPTER = "fake";
// 10,000 rows, each in its own transaction, twice.
vi.setConfig({ testTimeout: 600_000 });

const owner = createDatabase(inject("ownerDatabaseUrl"));
/** PILOT-B9, done when 1: the first import of 10,000 rows takes less than 5 minutes. */
const FIRST_RUN_MS = 5 * 60_000;

const UPLOAD = "mutation($name: String!, $mimeType: String!, $size: BigInt!) { uploadCreate(name: $name, mimeType: $mimeType, size: $size) { uploadTicket { fileId uploadUrl headers } errors { code reason } } }";
const JOB = "id total processed imported known rejected finishedAt reportFile { id name mimeType downloadUrl }";
const IMPORT = `mutation($fileId: ID!, $mapping: JSON!) { customerImport(fileId: $fileId, mapping: $mapping) { importJob { ${JOB} } errors { code reason field } } }`;
const READ = `query($id: ID!) { importJob(id: $id) { ${JOB} } }`;
const MAPPING = { name: "Name", phone: "Phone", email: "Email", address: { line1: "Street", city: "City", region: "State", postalCode: "ZIP" }, note: "Notes" };

type Job = { id: string; total: number; processed: number; imported: number; known: number; rejected: number; finishedAt: string | null; reportFile: { name: string; mimeType: string } | null };

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string };
const store = () => fileStore() as FakeFileStore;
const run = (query: string, variables: Record<string, unknown> = {}, login = founder) => staff(company.slug, login.cookie, query, variables);
const strip = (errors: { code: string; reason?: string | null; field?: string[] | null }[]) => errors.map(({ code, reason, field }) => ({ code, reason: reason ?? null, field: field ?? null }));
const stamp = Date.now().toString(36);

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Ina Import");
  specialist = await createLogin(owner, "Sol Special");
  company = await createStaffCompany(owner, founder);
  await addMember(owner, company.id, specialist, "specialist");
});

/** Uploads content with an upload link, as the browser does, and returns the id of the file. */
async function uploadFile(content: Uint8Array, mimeType = "text/csv") {
  const answer = await run(UPLOAD, { name: "customers.csv", mimeType, size: String(content.length) });
  expect(answer.data!.uploadCreate.errors).toEqual([]);
  const ticket = answer.data!.uploadCreate.uploadTicket;
  expect((await store().fetch(ticket.uploadUrl, { method: "PUT", body: content, headers: ticket.headers })).status).toBe(200);
  return ticket.fileId as string;
}

/** Starts an import of the content and returns the job. */
async function startImport(content: string, mapping: unknown = MAPPING): Promise<Job> {
  const answer = await run(IMPORT, { fileId: await uploadFile(new TextEncoder().encode(content)), mapping });
  expect(answer.data!.customerImport.errors).toEqual([]);
  return answer.data!.customerImport.importJob as Job;
}

/** The event of a job, as the worker gives it to the handler. */
async function eventOf(jobId: string): Promise<DomainEvent> {
  const row = await owner.outboxEvent.findFirstOrThrow({ where: { tenantId: company.id, entityId: jobId, eventType: IMPORT_STARTED } });
  const payload = row.payload as { occurredAt: string; data: Record<string, unknown> };
  return { id: row.id, type: row.eventType, tenantId: row.tenantId, occurredAt: new Date(payload.occurredAt), entity: { type: row.entityType, id: row.entityId }, data: payload.data };
}

async function finished(jobId: string): Promise<Job> {
  await processImport(await eventOf(jobId));
  return (await run(READ, { id: jobId })).data!.importJob as Job;
}

/** The text of the report of a job. */
async function reportOf(jobId: string): Promise<string> {
  const job = await owner.importJob.findUniqueOrThrow({ where: { id: jobId }, include: { reportFile: true } });
  return new TextDecoder().decode(await fileStore().read(job.reportFile!.storageKey));
}

const customersNamed = (prefix: string) => owner.customer.count({ where: { tenantId: company.id, displayName: { startsWith: prefix } } });

/** A file of `count` customers whose names start with `prefix`, each with its own email. */
function bigFile(prefix: string, count: number) {
  const rows = Array.from({ length: count }, (_, index) => `${prefix} ${index},,${prefix.toLowerCase()}-${index}-${stamp}@company.example,,,,,`);
  return ["Name,Phone,Email,Street,City,State,ZIP,Notes", ...rows].join("\n");
}

describe("customerImport", () => {
  it("imports each good row, reports each refused and known row, and repeats without duplicates", async () => {
    const file = [
      "Name;Phone;Email;Street;City;State;ZIP;Notes",
      `Ann Able;(206) 555-0142;ann-${stamp}@company.example;1 Pine St;Seattle;WA;98101;=HYPERLINK("x")`,
      `Bo Both;;bo-${stamp}@company.example;;;;;`,
      `;;nobody-${stamp}@company.example;;;;;`,
      `Cy Contactless;;;;;;;`,
      `Di Dial;12;;;;;;`,
      `Ed Email;;ed at example;;;;;`,
      `Fay Flat;;fay-${stamp}@company.example;2 Oak St;;WA;98101;`,
      `${"L".repeat(201)};;long-${stamp}@company.example;;;;;`,
      // The same email as Bo, in the same file: known.
      `Bo Again;;BO-${stamp}@company.example;;;;;`,
    ].join("\r\n");
    const job = await startImport(file);
    expect(job).toMatchObject({ processed: 0, finishedAt: null });
    const done = await finished(job.id);
    expect(done).toMatchObject({ total: 9, processed: 9, imported: 2, known: 1, rejected: 6, reportFile: { name: "customers-report.csv", mimeType: "text/csv" } });
    expect(done.finishedAt).not.toBeNull();

    const ann = await owner.customer.findFirstOrThrow({ where: { tenantId: company.id, displayName: "Ann Able" }, include: { contacts: true, addresses: true } });
    expect(ann.contacts.map((contact) => contact.kind).sort()).toEqual(["email", "phone"]);
    expect(ann.addresses[0].address).toMatchObject({ line1: "1 Pine St", city: "Seattle", country: "US" });
    expect(await owner.note.count({ where: { tenantId: company.id, subjectId: ann.id } })).toBe(1);
    expect(await customersNamed("Bo ")).toBe(1);

    const report = await reportOf(job.id);
    const lines = report.replace(/^\uFEFF/, "").trim().split("\r\n");
    expect(lines[0]).toBe("Line,Reason,Name,Phone,Email,Street,City,State,ZIP,Notes");
    expect(lines.slice(1).map((line) => line.split(",")[0])).toEqual(["4", "5", "6", "7", "8", "9", "10"]);
    expect(report).toContain("The name is missing.");
    expect(report).toContain("Neither a phone nor an email.");
    expect(report).toContain("The phone is not a phone number.");
    expect(report).toContain("The email is not an email address.");
    expect(report).toContain("The address needs a street, a city, a state or region and a postal code.");
    expect(report).toContain("A value is too long.");
    expect(report).toContain("Known: a customer has this phone or email. Nothing was changed.");

    // The same file again adds nothing: every good row is known now.
    const again = await finished((await startImport(file)).id);
    expect(again).toMatchObject({ total: 9, imported: 0, known: 3, rejected: 6 });
    expect(await customersNamed("Ann Able")).toBe(1);
  });

  it("puts an apostrophe before a cell that a spreadsheet would run, but not before a phone", async () => {
    const job = await finished(
      (
        await startImport(`Name,Phone,Email,Street,City,State,ZIP,Notes\n=SUM(A1),+1 206 555 0199,@x,,,,,\n`)
      ).id,
    );
    expect(job).toMatchObject({ rejected: 1 });
    expect(await reportOf(job.id)).toContain(`'=SUM(A1),+1 206 555 0199,'@x`);
  });

  it("takes a corrected report again as it is", async () => {
    const first = await finished(
      (
        await startImport(
          ["Name,Phone,Email,Street,City,State,ZIP,Notes", "Cy Fixme,,,,,,,", `=Eq Name,,eq-at-${stamp},,,,,`, `Kay Kept,,kay-${stamp}@company.example,,,,,`].join("\n"),
        )
      ).id,
    );
    expect(first).toMatchObject({ imported: 1, rejected: 2 });
    // The person fills in what each row lacks in a spreadsheet and saves the report with its Line and Reason columns.
    const corrected = (await reportOf(first.id))
      .replace("Cy Fixme,,,", `Cy Fixme,,cy-${stamp}@company.example,`)
      .replace(`eq-at-${stamp}`, `eq-${stamp}@company.example`);
    const again = await finished((await startImport(corrected)).id);
    expect(again).toMatchObject({ total: 2, imported: 2, known: 0, rejected: 0 });
    expect(await customersNamed("Cy Fixme")).toBe(1);
    // The apostrophe that the report put before the name is taken off again.
    expect(await customersNamed("=Eq Name")).toBe(1);
  });

  it("imports 10,000 rows in less than 5 minutes, and the same file again adds nothing (done when 1)", async () => {
    const file = bigFile("Big", IMPORT_MAX_ROWS);
    const started = Date.now();
    const first = await finished((await startImport(file)).id);
    expect(Date.now() - started).toBeLessThan(FIRST_RUN_MS);
    expect(first).toMatchObject({ total: IMPORT_MAX_ROWS, imported: IMPORT_MAX_ROWS, known: 0, rejected: 0 });
    const second = await finished((await startImport(file)).id);
    expect(second).toMatchObject({ total: IMPORT_MAX_ROWS, imported: 0, known: IMPORT_MAX_ROWS });
    expect(await customersNamed("Big ")).toBe(IMPORT_MAX_ROWS);
  });

  it("continues after the last saved row when the worker stopped, and two runs save each row once (done when 2)", async () => {
    const count = 300;
    const job = await startImport(bigFile("Restart", count));
    const event = await eventOf(job.id);
    await processImport(event, { stopAfterRows: 120 });
    expect((await run(READ, { id: job.id })).data!.importJob).toMatchObject({ processed: 120, finishedAt: null });
    // The event is given again after the stop, to two workers at once.
    await Promise.all([processImport(event), processImport(event)]);
    expect((await run(READ, { id: job.id })).data!.importJob).toMatchObject({ total: count, processed: count, imported: count });
    expect(await customersNamed("Restart ")).toBe(count);
  });

  it("refuses a second import while one runs", async () => {
    const running = await startImport(bigFile("Running", 3));
    const answer = await run(IMPORT, { fileId: await uploadFile(new TextEncoder().encode(bigFile("Second", 1))), mapping: MAPPING });
    expect(strip(answer.data!.customerImport.errors)).toEqual([{ code: "CONFLICT", reason: "import_running", field: null }]);
    await finished(running.id);
  });

  it("refuses a person who may change only their own customers", async () => {
    // The range is checked first: no file is needed to be refused.
    const answer = await run(IMPORT, { fileId: crypto.randomUUID(), mapping: MAPPING }, specialist);
    expect(strip(answer.data!.customerImport.errors)).toEqual([{ code: "FORBIDDEN", reason: null, field: null }]);
  });

  it("needs a column for the name, and a CSV file", async () => {
    const fileId = await uploadFile(new TextEncoder().encode(bigFile("NoName", 1)));
    const noName = await run(IMPORT, { fileId, mapping: { email: "Email", fax: "Fax" } });
    expect(strip(noName.data!.customerImport.errors)).toEqual([
      { code: "VALIDATION", reason: "invalid", field: ["mapping", "fax"] },
      { code: "VALIDATION", reason: "required", field: ["mapping", "name"] },
    ]);
    const text = await uploadFile(new TextEncoder().encode(bigFile("Plain", 1)), "text/plain");
    const plain = await run(IMPORT, { fileId: text, mapping: MAPPING });
    expect(strip(plain.data!.customerImport.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_refused", field: ["fileId"] }]);
  });

  it("reports a mapped column that the file does not have on each row", async () => {
    const job = await finished((await startImport("Full name,Email\nGus,gus@company.example\n")).id);
    expect(job).toMatchObject({ total: 1, imported: 0, rejected: 1 });
    expect(await reportOf(job.id)).toContain("The name is missing.");
  });

  it("refuses a row that cannot be saved as failed and imports the next rows", async () => {
    const job = await startImport(`Name,Phone,Email,Street,City,State,ZIP,Notes\nFay Fail ${stamp},,fay.${stamp}@company.example,,,,,Gate code 12\nGil Good ${stamp},,gil.${stamp}@company.example,,,,,\n`);
    // The note of the first row names an author that is not a member, so saving that row breaks a reference.
    const event = await eventOf(job.id);
    await processImport({ ...event, data: { membershipId: crypto.randomUUID() } });
    const done = (await run(READ, { id: job.id })).data!.importJob as Job;
    expect(done).toMatchObject({ total: 2, processed: 2, imported: 1, rejected: 1 });
    expect(done.finishedAt).not.toBeNull();
    expect(await reportOf(job.id)).toContain("2,This row could not be saved.");
    expect(await owner.customer.count({ where: { tenantId: company.id, displayName: `Gil Good ${stamp}` } })).toBe(1);
    expect(await owner.customer.count({ where: { tenantId: company.id, displayName: `Fay Fail ${stamp}` } })).toBe(0);
  });

  it("closes a job that stopped moving, so the company can import again", async () => {
    const stuck = await startImport(bigFile("Stuck", 3));
    await processImport(await eventOf(stuck.id), { stopAfterRows: 1 });
    const now = new Date();
    // A job that moved a minute ago stays open.
    expect(await closeStuckImports(now, { tenantId: company.id })).toBe(0);
    await owner.importJob.update({ where: { id: stuck.id }, data: { updatedAt: new Date(now.getTime() - IMPORT_STUCK_MS - 1) } });
    expect(await closeStuckImports(now, { tenantId: company.id })).toBe(1);
    const closed = (await run(READ, { id: stuck.id })).data!.importJob as Job;
    expect(closed).toMatchObject({ processed: 1, imported: 1 });
    expect(closed.finishedAt).not.toBeNull();
    expect(closed.reportFile).not.toBeNull();
    expect(await reportOf(stuck.id)).toContain(",This row could not be saved.");
    // A late run of the event changes nothing, and a new import starts.
    await processImport(await eventOf(stuck.id));
    expect(((await run(READ, { id: stuck.id })).data!.importJob as Job).processed).toBe(1);
    await finished((await startImport(bigFile("After", 1))).id);
  });
});
