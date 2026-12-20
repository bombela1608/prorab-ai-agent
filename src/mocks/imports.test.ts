import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import { mockFile, putMockFile } from "./files";
import type { RoleName } from "./roles";

// PILOT-F7: the mock of customerImport and importJob answers as PILOT-B9 does, for the import page.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

const UPLOAD = `mutation($name: String!, $size: BigInt!) { uploadCreate(name: $name, mimeType: "text/csv", size: $size) { uploadTicket { fileId } errors { code } } }`;
const IMPORT = `mutation($fileId: ID!, $mapping: JSON!) { customerImport(fileId: $fileId, mapping: $mapping) {
  importJob { id total processed imported known rejected finishedAt reportFile { name downloadUrl } } errors { code reason field }
} }`;
const JOB = `query($id: ID!) { importJob(id: $id) { id total imported known rejected finishedAt } }`;
const CUSTOMERS = `query($search: String) { customers(filter: { search: $search }) { nodes { displayName contacts { kind value } addresses { address { city country } } } } }`;

type Payload = {
  importJob: { id: string; total: number; processed: number; imported: number; known: number; rejected: number; finishedAt: string | null; reportFile: { name: string; downloadUrl: string } | null } | null;
  errors: { code: string; reason: string | null; field: string[] | null }[];
};

async function uploaded(csv: string): Promise<string> {
  const bytes = new TextEncoder().encode(csv);
  const answer = await run<{ uploadCreate: { uploadTicket: { fileId: string } } }>(UPLOAD, { name: "customers.csv", size: String(bytes.length) });
  const fileId = answer.uploadCreate.uploadTicket.fileId;
  expect(putMockFile(fileId, bytes, "text/csv")).toBe(true);
  return fileId;
}

const start = async (fileId: string, mapping: unknown, role: RoleName = "Owner") => (await run<{ customerImport: Payload }>(IMPORT, { fileId, mapping }, role)).customerImport;

const MAPPING = { name: "Full Name", phone: "Mobile", email: "E-mail", address: { line1: "Street", city: "City", region: "State", postalCode: "ZIP" } };
const CSV = [
  "Full Name,Mobile,E-mail,Street,City,State,ZIP",
  "Imke Import,(415) 555-0187,,1 Pine St,Oakland,CA,94601",
  "Jane Again,(415) 555-0133,,,,,",
  ",415 555 0178,,,,,",
  "Twice Same,,twice@example.com,,,,",
  "Twice Other,,TWICE@example.com,,,,",
].join("\n");

beforeEach(() => resetMock());

describe("customer import mock", () => {
  it("imports good rows, reports known and refused ones, and offers the report", async () => {
    const answer = await start(await uploaded(CSV), MAPPING);
    expect(answer.errors).toEqual([]);
    expect(answer.importJob).toMatchObject({ total: 5, processed: 5, imported: 2, known: 2, rejected: 1, reportFile: { name: "import-report.csv" } });
    expect(answer.importJob!.finishedAt).not.toBeNull();

    const found = (await run<{ customers: { nodes: { displayName: string; contacts: { kind: string; value: string }[]; addresses: { address: { city: string; country: string } }[] }[] } }>(CUSTOMERS, { search: "Imke" })).customers.nodes;
    expect(found).toEqual([{ displayName: "Imke Import", contacts: [{ kind: "PHONE", value: "+14155550187" }], addresses: [{ address: { city: "Oakland", country: "US" } }] }]);

    const reportId = answer.importJob!.reportFile!.downloadUrl.split("/").at(-1)!;
    const report = new TextDecoder().decode(mockFile(reportId)!.content);
    expect(report).toContain("3,Known: a customer has this phone or email. Nothing was changed.,Jane Again");
    expect(report).toContain("4,The name is missing.");
    expect(report).toContain("6,Known");

    const job = await run<{ importJob: { id: string; imported: number } }>(JOB, { id: answer.importJob!.id });
    expect(job.importJob).toMatchObject({ imported: 2 });
  });

  it("needs a column for the name, and an upload of a CSV file", async () => {
    const fileId = await uploaded(CSV);
    expect((await start(fileId, { phone: "Mobile" })).errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["mapping", "name"] }]);
    expect((await start("00000000-0000-4000-8000-000000000000", MAPPING)).errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["fileId"] }]);
  });

  it("refuses a person who may change only own customers", async () => {
    const fileId = await uploaded(CSV);
    expect((await start(fileId, MAPPING, "Specialist")).errors).toEqual([{ code: "FORBIDDEN", reason: null, field: null }]);
  });
});
