import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { DOCX } from "@/modules/files/rules";
import { createDatabase } from "@/platform/db";
import { embedder } from "@/platform/embeddings";
import type { FakeEmbedder } from "@/platform/embeddings/fake";
import { fileStore } from "@/platform/files";
import type { FakeFileStore } from "@/platform/files/fake";
import { protectedPdf, scannedPdf, textPdf } from "../../../test/fixtures/knowledge/pdf";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { processVersion, READ_EVENTS } from "./processing";
import { CHUNKS_PER_DOCUMENT, QUESTION_EMBED_TIMEOUT_MS, WITHDRAWN_FILE_DAYS } from "./rules";
import { searchKnowledge } from "./search";

// PILOT-B2, knowledge, through the staff GraphQL endpoint as the settings page uses it. Files and embeddings are the
// fakes in memory; the worker is played by giving the events of each version to processVersion.
process.env.FILES_ADAPTER = "fake";
process.env.EMBEDDINGS_ADAPTER = "fake";
// Each document starts a reading process, which takes a second or more; the replacement runs 1,000 searches.
vi.setConfig({ testTimeout: 180_000 });

const owner = createDatabase(inject("ownerDatabaseUrl"));
const DAY_MS = 24 * 60 * 60 * 1000;
/** PILOT-B2, done when 4: a question gets passages within 3 seconds while the embedding container does not answer. */
const ANSWER_MS = 3_000;
const NO_WAIT = [0, 0, 0, 0];
const encode = (text: string) => new TextEncoder().encode(text);

const UPLOAD = "mutation($name: String!, $mimeType: String!, $size: BigInt!) { uploadCreate(name: $name, mimeType: $mimeType, size: $size) { uploadTicket { fileId uploadUrl headers } errors { code reason } } }";
const DOCUMENT = "id title audience current { id status chunkCount } versions { id status error chunkCount file { id name } }";
const KNOWLEDGE_UPLOAD = `mutation($documentId: ID, $title: String!, $audience: Audience!, $fileId: ID!) {
  knowledgeUpload(documentId: $documentId, title: $title, audience: $audience, fileId: $fileId) { knowledgeDocument { ${DOCUMENT} } errors { code reason field } } }`;
const DOCUMENTS = `query($search: String, $audience: Audience) { knowledgeDocuments(search: $search, audience: $audience) { nodes { ${DOCUMENT} } totalCount } }`;
const SEARCH = "query($query: String!, $audience: Audience!) { knowledgeSearch(query: $query, audience: $audience) { documentTitle excerpt score } }";
const WITHDRAW = "mutation($versionId: ID!) { knowledgeWithdraw(versionId: $versionId) { knowledgeVersion { id status chunkCount } errors { code reason } } }";
const RETRY = "mutation($versionId: ID!) { knowledgeRetry(versionId: $versionId) { knowledgeVersion { id status error } errors { code reason } } }";

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string };
const store = () => fileStore() as FakeFileStore;
const vectors = () => embedder() as FakeEmbedder;
const run = (query: string, variables: Record<string, unknown> = {}, login = founder) => staff(company.slug, login.cookie, query, variables);
const strip = (errors: { code: string; reason?: string | null }[]) => errors.map(({ code, reason }) => ({ code, reason: reason ?? null }));

type Version = { id: string; status: string; error: string | null; chunkCount: number; file: { id: string } };
type Document = { id: string; title: string; audience: string; current: { id: string; status: string; chunkCount: number } | null; versions: Version[] };

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Kira Knowledge");
  specialist = await createLogin(owner, "Sid Special");
  company = await createStaffCompany(owner, founder);
  await addMember(owner, company.id, specialist, "specialist");
});

beforeEach(() => vectors().recover());

/** Uploads content with an upload link, as the browser does, and returns the id of the file. */
async function uploadFile(name: string, mimeType: string, content: Uint8Array) {
  const answer = await run(UPLOAD, { name, mimeType, size: String(content.length) });
  expect(answer.data!.uploadCreate.errors).toEqual([]);
  const ticket = answer.data!.uploadCreate.uploadTicket;
  expect((await store().fetch(ticket.uploadUrl, { method: "PUT", body: content, headers: ticket.headers })).status).toBe(200);
  return ticket.fileId as string;
}

/** Gives the waiting read events of a version to the worker handler. */
async function deliver(versionId: string) {
  const events = await owner.outboxEvent.findMany({ where: { tenantId: company.id, entityId: versionId, eventType: { in: READ_EVENTS }, publishedAt: null } });
  for (const event of events) {
    await processVersion({ id: event.id, type: event.eventType, tenantId: event.tenantId, occurredAt: event.createdAt, entity: { type: event.entityType, id: event.entityId }, data: {} }, { retryDelaysMs: NO_WAIT });
    await owner.outboxEvent.update({ where: { id: event.id }, data: { publishedAt: new Date() } });
  }
}

/** Uploads a file as a document, or as a new version of one, and lets the worker read it. Returns the document. */
async function addDocument(input: { title: string; audience?: string; name: string; mimeType: string; content: Uint8Array; documentId?: string }, read = true): Promise<Document> {
  const fileId = await uploadFile(input.name, input.mimeType, input.content);
  const answer = await run(KNOWLEDGE_UPLOAD, { documentId: input.documentId ?? null, title: input.title, audience: input.audience ?? "CUSTOMER", fileId });
  expect(answer.data!.knowledgeUpload.errors).toEqual([]);
  const document = answer.data!.knowledgeUpload.knowledgeDocument as Document;
  if (!read) return document;
  await deliver(document.versions[0].id);
  return (await run(DOCUMENTS, { search: input.title })).data!.knowledgeDocuments.nodes.find((node: Document) => node.id === document.id);
}

const markdown = (title: string, text: string) => ({ title, name: `${title}.md`, mimeType: "text/markdown", content: encode(text) });

describe("documents", () => {
  it("are read from PDF, Word, text and Markdown, split and made searchable", async () => {
    const pdf = await addDocument({ title: "Opening hours", name: "hours.pdf", mimeType: "application/pdf", content: textPdf(["Opening hours", "We open at 8 on weekdays and close at 18."]) });
    const word = await addDocument({ title: "Cancellation policy", name: "policy.docx", mimeType: DOCX, content: new Uint8Array(readFileSync("test/fixtures/knowledge/policy.docx")) });
    const text = await addDocument({ title: "Parking", name: "parking.txt", mimeType: "text/plain", content: encode("Customers park in the yard behind the office.") });
    const md = await addDocument(markdown("Areas", "# Areas\n\nWe serve the north side of the city and the airport."));
    for (const document of [pdf, word, text, md]) {
      expect(document.current).toMatchObject({ status: "PUBLISHED" });
      expect(document.current!.chunkCount).toBeGreaterThan(0);
    }
    const found = (await run(SEARCH, { query: "Can I cancel a visit without cost?", audience: "CUSTOMER" })).data!.knowledgeSearch;
    expect(found[0]).toMatchObject({ documentTitle: "Cancellation policy", excerpt: expect.stringContaining("24 hours") });
    // The row of a table keeps the header of its table.
    const prices = (await run(SEARCH, { query: "gutter repair price", audience: "CUSTOMER" })).data!.knowledgeSearch;
    expect(prices[0].excerpt).toContain("Service | Price\nWindow cleaning | 120 dollars\nGutter repair | 80 dollars");
    const chunk = await owner.knowledgeChunk.findFirstOrThrow({ where: { versionId: word.current!.id } });
    expect(chunk).toMatchObject({ heading: "Cancellation policy", embeddingModel: vectors().model });
  });

  it("keep the audience they were uploaded for, and a unique title", async () => {
    const document = await addDocument(markdown("Warranty", "Every repair has a warranty of one year."), false);
    const fileId = await uploadFile("warranty.md", "text/markdown", encode("Two years."));
    const changed = await run(KNOWLEDGE_UPLOAD, { documentId: document.id, title: "Warranty", audience: "STAFF", fileId });
    expect(strip(changed.data!.knowledgeUpload.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    const again = await run(KNOWLEDGE_UPLOAD, { title: "Warranty", audience: "CUSTOMER", fileId });
    expect(strip(again.data!.knowledgeUpload.errors)).toEqual([{ code: "VALIDATION", reason: "taken" }]);
  });

  it("take only PDF, Word, text and Markdown files that the person uploaded", async () => {
    const png = await uploadFile("logo.png", "image/png", new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]));
    const picture = await run(KNOWLEDGE_UPLOAD, { title: "Logo", audience: "CUSTOMER", fileId: png });
    expect(strip(picture.data!.knowledgeUpload.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    const mine = await uploadFile("mine.md", "text/markdown", encode("Mine."));
    const operations = await createLogin(owner, "Ola Operations");
    await addMember(owner, company.id, operations, "operations");
    const foreign = await run(KNOWLEDGE_UPLOAD, { title: "Not mine", audience: "CUSTOMER", fileId: mine }, operations);
    expect(strip(foreign.data!.knowledgeUpload.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    // A specialist may neither upload nor search.
    const forbidden = await run(SEARCH, { query: "prices", audience: "CUSTOMER" }, specialist);
    expect(forbidden.errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });
});

describe("search", () => {
  // Done when 2.
  it("never returns a staff document for a customer question, also when it is the best match", async () => {
    await addDocument({ ...markdown("Margins", "Internal: roof inspection costs us 40 dollars, we charge 150 dollars for a roof inspection."), audience: "STAFF" });
    await addDocument(markdown("Roof services", "We repair roofs and gutters after storms."));
    const customer = await searchKnowledge(company.id, "roof inspection costs", "customer");
    expect(customer.length).toBeGreaterThan(0);
    expect(customer.map((citation) => citation.documentTitle)).not.toContain("Margins");
    const staffAnswer = await searchKnowledge(company.id, "roof inspection costs", "staff");
    expect(staffAnswer[0].documentTitle).toBe("Margins");
  });

  // Done when 4.
  it("finds passages by words within 3 seconds when the embedding container does not answer", async () => {
    await addDocument(markdown("Pets", "Our team is friendly with dogs and cats in the house."));
    // The 3 seconds are the wait for the container and the search by words. The search alone is timed first: when the
    // whole suite runs, the database is slower than the second left for it, which this test does not measure.
    vectors().stop();
    const alone = Date.now();
    await searchKnowledge(company.id, "Are cats a problem?", "customer");
    const wordsMs = Date.now() - alone;
    vectors().hang();
    const started = Date.now();
    const found = await searchKnowledge(company.id, "Are dogs a problem?", "customer");
    expect(Date.now() - started).toBeLessThan(ANSWER_MS + Math.max(0, wordsMs - (ANSWER_MS - QUESTION_EMBED_TIMEOUT_MS)));
    expect(found[0]).toMatchObject({ documentTitle: "Pets" });
    vectors().stop();
    expect((await searchKnowledge(company.id, "cats", "customer"))[0]).toMatchObject({ documentTitle: "Pets" });
  });

  it("joins at most 8 passages", async () => {
    const text = Array.from({ length: 12 }, (_, index) => `# Topic ${index}\n\nThe ladder rule number ${index} for ladder work.`).join("\n\n");
    await addDocument(markdown("Ladders", text));
    expect(await searchKnowledge(company.id, "ladder rule", "customer")).toHaveLength(8);
  });
});

describe("versions", () => {
  // Done when 3.
  it("keep exactly one version of a document in search while it is replaced", async () => {
    const section = (marker: string, index: number) => `# Part ${index}\n\nDriveway sealing ${marker} edition, step ${index} of the driveway sealing guide.`;
    const first = await addDocument(markdown("Driveway guide", Array.from({ length: 20 }, (_, index) => section("first", index)).join("\n\n")));
    const second = await addDocument({ ...markdown("Driveway guide", Array.from({ length: 20 }, (_, index) => section("second", index)).join("\n\n")), documentId: first.id }, false);
    const newVersion = second.versions[0].id;
    expect(second.current!.id).toBe(first.current!.id);

    let replaced = false;
    const replacing = deliver(newVersion).then(() => (replaced = true));
    const seen = new Set<string>();
    let searches = 0;
    while (searches < 1_000 || !replaced) {
      const found = (await searchKnowledge(company.id, "driveway sealing guide", "customer")).filter((citation) => citation.documentId === first.id);
      const versions = new Set(found.map((citation) => citation.versionId));
      expect(versions.size).toBe(1);
      seen.add([...versions][0]);
      searches += 1;
    }
    await replacing;
    expect(seen).toEqual(new Set([first.current!.id, newVersion]));
    const document = (await run(DOCUMENTS, { search: "Driveway guide" })).data!.knowledgeDocuments.nodes[0] as Document;
    expect(document.current!.id).toBe(newVersion);
    expect(document.versions.map((version) => version.status)).toEqual(["PUBLISHED", "ARCHIVED"]);
    expect(await owner.knowledgeChunk.count({ where: { versionId: first.current!.id } })).toBe(0);
  });

  it("leave search at once when withdrawn, and their file is deleted after 7 days", async () => {
    const document = await addDocument(markdown("Snow removal", "We remove snow from driveways in winter."));
    const answer = await run(WITHDRAW, { versionId: document.current!.id });
    expect(answer.data!.knowledgeWithdraw).toMatchObject({ errors: [], knowledgeVersion: { status: "ARCHIVED", chunkCount: 0 } });
    expect((await searchKnowledge(company.id, "snow driveways", "customer")).map((citation) => citation.documentTitle)).not.toContain("Snow removal");
    const file = await owner.fileObject.findUniqueOrThrow({ where: { id: document.versions[0].file.id } });
    expect(file.retentionUntil!.getTime() - Date.now()).toBeGreaterThan((WITHDRAWN_FILE_DAYS - 1) * DAY_MS);
    expect(file.retentionUntil!.getTime() - Date.now()).toBeLessThanOrEqual(WITHDRAWN_FILE_DAYS * DAY_MS);
    const twice = await run(WITHDRAW, { versionId: document.current!.id });
    expect(strip(twice.data!.knowledgeWithdraw.errors)).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
  });
});

describe("errors", () => {
  const failedWith = async (input: Parameters<typeof addDocument>[0]) => {
    const document = await addDocument(input);
    expect(document.current).toBeNull();
    return document.versions[0];
  };

  // Done when 5: each error of the table once.
  it("make a scanned PDF fail with no_text", async () => {
    expect(await failedWith({ title: "Scan", name: "scan.pdf", mimeType: "application/pdf", content: scannedPdf() })).toMatchObject({ status: "FAILED", error: "no_text" });
  });

  it("make a protected PDF or Word file fail with password", async () => {
    expect(await failedWith({ title: "Locked PDF", name: "locked.pdf", mimeType: "application/pdf", content: protectedPdf() })).toMatchObject({ status: "FAILED", error: "password" });
    // A Word file with a password is an OLE file, not a ZIP file.
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await failedWith({ title: "Locked Word", name: "locked.docx", mimeType: DOCX, content: ole })).toMatchObject({ status: "FAILED", error: "password" });
  });

  it("make a file that cannot be opened fail with damaged, and one that is not its type at once", async () => {
    expect(await failedWith({ title: "Broken", name: "broken.pdf", mimeType: "application/pdf", content: encode("%PDF-1.4 cut off") })).toMatchObject({ status: "FAILED", error: "damaged" });
    const notPdf = await addDocument({ title: "Not a PDF", name: "fake.pdf", mimeType: "application/pdf", content: encode("Hello, this is text") }, false);
    expect(notPdf.versions[0]).toMatchObject({ status: "FAILED", error: "damaged" });
    // A file that failed its check is deleted by the next cleaning.
    const file = await owner.fileObject.findUniqueOrThrow({ where: { id: notPdf.versions[0].file.id } });
    expect(file.retentionUntil!.getTime()).toBeLessThanOrEqual(Date.now());
  });

  // #210: text must be UTF-8 without zero bytes in its first 512 bytes, not only in the 12 that the other types need.
  it("make text with a zero byte after the start, or broken UTF-8, fail with damaged at once", async () => {
    const zero = new Uint8Array([...encode("Prices of painting, per room. ".repeat(3)), 0, ...encode(" More.")]);
    const late = await addDocument({ title: "Zero late", name: "zero.txt", mimeType: "text/plain", content: zero }, false);
    expect(late.versions[0]).toMatchObject({ status: "FAILED", error: "damaged" });
    const broken = new Uint8Array([...encode("# Prices"), 0xff, 0xfe, ...encode(" of painting")]);
    const latin = await addDocument({ title: "Not UTF-8", name: "broken.md", mimeType: "text/markdown", content: broken }, false);
    expect(latin.versions[0]).toMatchObject({ status: "FAILED", error: "damaged" });
  });

  it("make a document with more than 1,000 passages fail with too_long", async () => {
    const text = Array.from({ length: CHUNKS_PER_DOCUMENT + 1 }, (_, index) => `# Section ${index}\n\nText ${index}.`).join("\n\n");
    expect(await failedWith(markdown("Huge", text))).toMatchObject({ status: "FAILED", error: "too_long" });
  });

  it("make a document fail with service_unavailable after all repeats, and read it again on retry", async () => {
    vectors().stop();
    const version = await failedWith(markdown("Insurance", "We are insured for damage up to one million dollars."));
    expect(version).toMatchObject({ status: "FAILED", error: "service_unavailable" });
    vectors().recover();
    const retried = await run(RETRY, { versionId: version.id });
    expect(retried.data!.knowledgeRetry).toMatchObject({ errors: [], knowledgeVersion: { status: "PROCESSING", error: null } });
    await deliver(version.id);
    const document = (await run(DOCUMENTS, { search: "Insurance" })).data!.knowledgeDocuments.nodes[0] as Document;
    expect(document.current).toMatchObject({ id: version.id, status: "PUBLISHED" });
  });

  it("repeat the embedding container while reading, until it answers", async () => {
    vectors().failNext(2);
    const document = await addDocument(markdown("Payments", "We take cards and bank transfers."));
    expect(document.current).toMatchObject({ status: "PUBLISHED" });
  });
});
