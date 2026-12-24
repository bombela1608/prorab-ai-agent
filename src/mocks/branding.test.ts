import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import type { Answer } from "../../test/staff";
import { putMockFile } from "./files";

// The mock of the look of a company (PILOT-B4) that the page of #423 runs against.

async function run(query: string, variables: Record<string, unknown> = {}, role: "Owner" | "Finance" = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  return JSON.parse(JSON.stringify(result)) as Answer;
}

const BRANDING = "displayName logo { id name } primaryColor";
const READ = `{ branding { ${BRANDING} } }`;
const SAVE = `mutation($input: BrandingInput!) { brandingSave(input: $input) { branding { ${BRANDING} } errors { code reason } } }`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

async function upload(name: string, mimeType: string, content: Uint8Array) {
  const created = await run("mutation($n: String!, $m: String!, $s: BigInt!) { uploadCreate(name: $n, mimeType: $m, size: $s) { uploadTicket { fileId } errors { code } } }", { n: name, m: mimeType, s: String(content.length) });
  const fileId = created.data!.uploadCreate.uploadTicket.fileId as string;
  expect(putMockFile(fileId, content, mimeType)).toBe(true);
  return fileId;
}

beforeEach(() => resetMock());

describe("branding of the mock", () => {
  it("shows the legal name until a look is saved, then the saved look", async () => {
    const before = (await run(READ)).data!.branding;
    expect(before).toMatchObject({ logo: null, primaryColor: null });
    expect(before.displayName).toBeTruthy();
    const logo = await upload("logo.png", "image/png", PNG);
    const answer = (await run(SAVE, { input: { displayName: "Alpha Plumbing", logoFileId: logo, primaryColor: "#1f6feb" } })).data!.brandingSave;
    expect(answer.errors).toEqual([]);
    expect((await run(READ)).data!.branding).toEqual({ displayName: "Alpha Plumbing", logo: { id: logo, name: "logo.png" }, primaryColor: "#1F6FEB" });
  });

  it("refuses a missing name, a wrong color and a file that is not a PNG or JPEG", async () => {
    const pdf = await upload("logo.pdf", "application/pdf", new TextEncoder().encode("%PDF-1.4 x"));
    const answer = (await run(SAVE, { input: { displayName: " ", logoFileId: pdf, primaryColor: "blue" } })).data!.brandingSave;
    expect(answer.errors).toEqual([{ code: "VALIDATION", reason: "required" }, { code: "VALIDATION", reason: "invalid" }, { code: "VALIDATION", reason: "wrong_type" }]);
    expect((await run(SAVE, { input: { displayName: "Alpha\r\nBcc: x@evil.test" } })).data!.brandingSave.errors).toEqual([{ code: "VALIDATION", reason: "control_characters" }]);
    expect((await run(SAVE, { input: { displayName: "billing@bank.example" } })).data!.brandingSave.errors).toEqual([{ code: "VALIDATION", reason: "email_sign" }]);
    const fake = await upload("fake.png", "image/png", new TextEncoder().encode("not a picture"));
    expect((await run(SAVE, { input: { displayName: "Alpha", logoFileId: fake } })).data!.brandingSave.errors).toEqual([{ code: "VALIDATION", reason: "not_matching" }]);
  });

  it("is changed only with tenant.manage", async () => {
    const answer = await run(SAVE, { input: { displayName: "Not mine" } }, "Finance");
    expect(answer.errors?.[0]?.message).toContain("tenant.manage");
  });
});
