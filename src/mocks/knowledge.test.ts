import { execute, parse } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockStaffSchema, resetMock } from "./api";
import { putMockFile } from "./files";
import { MOCK_KNOWLEDGE, MOCK_NO_TEXT_WORD, MOCK_READING_MS } from "./knowledge";

// The mock of the knowledge (PILOT-B2) that the page of PILOT-F3 runs against.

async function run(query: string, variables: Record<string, unknown> = {}, role: "Owner" | "Finance" = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  return JSON.parse(JSON.stringify(result)) as { data?: Record<string, never>; errors?: { message: string }[] };
}

const LIST = "{ knowledgeDocuments { nodes { id title audience current { id status error chunkCount file { name } } } } }";
const SEARCH = "query($q: String!, $a: Audience!) { knowledgeSearch(query: $q, audience: $a) { documentTitle excerpt score } }";
const UPLOAD = "mutation($t: String!, $a: Audience!, $f: ID!) { knowledgeUpload(title: $t, audience: $a, fileId: $f) { knowledgeDocument { id current { id status } } errors { code reason } } }";
const WITHDRAW = "mutation($v: ID!) { knowledgeWithdraw(versionId: $v) { knowledgeVersion { status } errors { code } } }";
const RETRY = "mutation($v: ID!) { knowledgeRetry(versionId: $v) { knowledgeVersion { status error } errors { code } } }";

type Row = { id: string; title: string; current: { id: string; status: string; error: string | null } };
const rows = async () => (await run(LIST)).data!.knowledgeDocuments as unknown as { nodes: Row[] };
const titles = async (query: string, audience: string) => ((await run(SEARCH, { q: query, a: audience })).data!.knowledgeSearch as unknown as { documentTitle: string }[]).map((c) => c.documentTitle);

/** A text file uploaded as the page does it: a link, the content, then knowledgeUpload. */
async function upload(name: string, text: string, audience = "CUSTOMER") {
  const created = await run("mutation($n: String!, $s: BigInt!) { uploadCreate(name: $n, mimeType: \"text/plain\", size: $s) { uploadTicket { fileId } errors { code } } }", { n: name, s: String(text.length) });
  const fileId = (created.data!.uploadCreate as unknown as { uploadTicket: { fileId: string } }).uploadTicket.fileId;
  expect(putMockFile(fileId, new TextEncoder().encode(text), "text/plain")).toBe(true);
  return (await run(UPLOAD, { t: name, a: audience, f: fileId })).data!.knowledgeUpload as unknown as { knowledgeDocument: Row; errors: unknown[] };
}

beforeEach(() => resetMock());
afterEach(() => vi.useRealTimers());

describe("knowledge of the mock", () => {
  it("lists the examples of alpha, with a failed file and its code", async () => {
    const { nodes } = await rows();
    expect(nodes.map((row) => row.title)).toEqual(expect.arrayContaining(["Price list 2026", "Warranty policy", "Staff handbook", "Old manual"]));
    expect(nodes.find((row) => row.id === MOCK_KNOWLEDGE.manual)!.current).toMatchObject({ status: "FAILED", error: "damaged" });
  });

  it("never finds a staff document as a customer", async () => {
    expect(await titles("Sundays", "CUSTOMER")).toEqual(["Price list 2026"]);
    expect(await titles("Sundays", "STAFF")).toEqual(expect.arrayContaining(["Price list 2026", "Staff handbook"]));
  });

  it("reads a new file for a moment, then finds its passages", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const added = await upload("Pets policy.txt", "We clean homes with dogs and cats.\n\nPets stay in another room.");
    expect(added.errors).toEqual([]);
    expect(added.knowledgeDocument.current.status).toBe("UPLOADED");
    expect(await titles("dogs", "CUSTOMER")).toEqual([]);
    vi.setSystemTime(Date.now() + MOCK_READING_MS);
    expect((await rows()).nodes.find((row) => row.id === added.knowledgeDocument.id)!.current.status).toBe("PUBLISHED");
    expect(await titles("dogs", "CUSTOMER")).toEqual(["Pets policy.txt"]);
  });

  it("fails a scanned file with no_text, and reads it again on retry", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const added = await upload(`Price ${MOCK_NO_TEXT_WORD}.txt`, "text");
    vi.setSystemTime(Date.now() + MOCK_READING_MS);
    const failed = (await rows()).nodes.find((row) => row.id === added.knowledgeDocument.id)!;
    expect(failed.current).toMatchObject({ status: "FAILED", error: "no_text" });
    const retried = await run(RETRY, { v: failed.current.id });
    expect(retried.data!.knowledgeRetry).toMatchObject({ knowledgeVersion: { status: "PROCESSING", error: null }, errors: [] });
  });

  it("takes a withdrawn document out of the search at once", async () => {
    const prices = (await rows()).nodes.find((row) => row.id === MOCK_KNOWLEDGE.prices)!;
    expect((await run(WITHDRAW, { v: prices.current.id })).data!.knowledgeWithdraw).toMatchObject({ knowledgeVersion: { status: "ARCHIVED" }, errors: [] });
    expect(await titles("Sundays", "CUSTOMER")).toEqual([]);
    expect((await run(WITHDRAW, { v: prices.current.id })).data!.knowledgeWithdraw).toMatchObject({ errors: [{ code: "INVALID_TRANSITION" }] });
  });

  it("refuses roles without knowledge.read", async () => {
    expect((await run(LIST, {}, "Finance")).errors?.[0].message).toBeTruthy();
  });
});
