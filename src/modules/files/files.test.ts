import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createDatabase } from "@/platform/db";
import { fileStore, FileNotFoundError } from "@/platform/files";
import type { FakeFileStore } from "@/platform/files/fake";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { deleteUnkeptFiles } from "./cleaning";
import { DOCX } from "./rules";
import { deleteCheckedUpload, FILE_CHECKED } from "./events";

// MVP-B8, files and attachments, through the staff GraphQL endpoint as the pages use it. The file store is the fake one
// in memory, which answers upload and download links as S3 does.
process.env.FILES_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));
const HOUR_MS = 3_600_000;
const PDF = new TextEncoder().encode("%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n");
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

const UPLOAD = "mutation($name: String!, $mimeType: String!, $size: BigInt!) { uploadCreate(name: $name, mimeType: $mimeType, size: $size) { uploadTicket { fileId uploadUrl headers expiresAt } errors { code reason field } } }";
const ADD = `mutation($subject: SubjectInput!, $fileId: ID!, $visibility: Visibility!) { attachmentAdd(subject: $subject, fileId: $fileId, visibility: $visibility) {
  attachment { id subject { type id label } visibility addedBy { type name } file { id name mimeType size scanState downloadUrl } } errors { code reason field } } }`;
const LIST = "query($subject: SubjectInput!) { attachments(subject: $subject) { nodes { id file { id name scanState } } totalCount } }";
const REMOVE = "mutation($id: ID!) { attachmentRemove(id: $id) { deletedId errors { code reason } } }";

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string };
let customerId: string;
const store = () => fileStore() as FakeFileStore;
const run = (query: string, variables: Record<string, unknown> = {}, login = founder) => staff(company.slug, login.cookie, query, variables);
const strip = (errors: { code: string; reason?: string | null }[]) => errors.map(({ code, reason }) => ({ code, reason: reason ?? null }));
const subject = () => ({ type: "CUSTOMER", id: customerId });

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Freya Files");
  specialist = await createLogin(owner, "Sam Special");
  company = await createStaffCompany(owner, founder);
  await addMember(owner, company.id, specialist, "specialist");
  customerId = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Petra Photo" } })).data!
    .customerSave.customer.id;
});

/** Asks for an upload of a declared type and size, and sends the content with the link, as the browser does. */
async function upload(name: string, mimeType: string, content: Uint8Array | null, size = content?.length ?? 0) {
  const answer = await run(UPLOAD, { name, mimeType, size: String(size) });
  expect(answer.data!.uploadCreate.errors).toEqual([]);
  const ticket = answer.data!.uploadCreate.uploadTicket;
  if (content) expect((await store().fetch(ticket.uploadUrl, { method: "PUT", body: content, headers: ticket.headers })).status).toBe(200);
  return ticket.fileId as string;
}

const attach = (fileId: string, login = founder, visibility = "INTERNAL") => run(ADD, { subject: subject(), fileId, visibility }, login);

/** Gives the FILE_CHECKED events of a file to their handler, as the worker does after the commit. */
async function deliverChecked(fileId: string) {
  const events = await owner.outboxEvent.findMany({ where: { tenantId: company.id, entityId: fileId, eventType: FILE_CHECKED } });
  for (const event of events) {
    await deleteCheckedUpload({ id: event.id, type: event.eventType, tenantId: event.tenantId, occurredAt: event.createdAt, entity: { type: event.entityType, id: event.entityId }, data: {} });
  }
  return events.length;
}

describe("attachments", () => {
  it("keep an uploaded PDF on a record, checked, with a download link", async () => {
    const fileId = await upload("Contract.pdf", "application/pdf", PDF);
    const answer = await attach(fileId);
    expect(answer.data!.attachmentAdd.errors).toEqual([]);
    const attachment = answer.data!.attachmentAdd.attachment;
    expect(attachment).toMatchObject({
      subject: { type: "CUSTOMER", id: customerId, label: "Petra Photo" },
      visibility: "INTERNAL",
      addedBy: { type: "MEMBER", name: "Freya Files" },
      file: { id: fileId, name: "Contract.pdf", mimeType: "application/pdf", size: String(PDF.length), scanState: "CLEAN" },
    });
    const download = await store().fetch(attachment.file.downloadUrl);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(PDF);
    const list = await run(LIST, { subject: subject() });
    expect(list.data!.attachments.nodes.map((node: { id: string }) => node.id)).toContain(attachment.id);
  });

  // MVP-B8, done when 4.
  it("refuse a file that claims to be a PDF but is not", async () => {
    const fileId = await upload("Not really.pdf", "application/pdf", PNG);
    const answer = await attach(fileId);
    expect(strip(answer.data!.attachmentAdd.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_refused" }]);
    const row = await owner.fileObject.findUniqueOrThrow({ where: { id: fileId } });
    expect(row.scanState).toBe("pending");
    expect(await owner.attachment.count({ where: { fileId } })).toBe(0);
  });

  it("refuse a text or Word file, which only documents for AI take", async () => {
    const fileId = await upload("notes.txt", "text/plain", new TextEncoder().encode("Opening hours"));
    expect(strip((await attach(fileId)).data!.attachmentAdd.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_refused" }]);
  });

  it("refuse a file whose size is not the declared one, and one that is not uploaded", async () => {
    // The upload link carries the declared size, so the file store refuses a larger body.
    const answer = await run(UPLOAD, { name: "Photo.png", mimeType: "image/png", size: String(PNG.length - 1) });
    const ticket = answer.data!.uploadCreate.uploadTicket;
    expect((await store().fetch(ticket.uploadUrl, { method: "PUT", body: PNG, headers: ticket.headers })).status).toBe(403);
    expect(strip((await attach(ticket.fileId)).data!.attachmentAdd.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_not_ready" }]);
    // A file that has another size in the store anyway is refused from its size alone, without reading it.
    const bigger = await upload("Photo.png", "image/png", PNG);
    const row = await owner.fileObject.update({ where: { id: bigger }, data: { sizeBytes: PNG.length + 1 } });
    const read = vi.spyOn(store(), "read");
    expect(strip((await attach(bigger)).data!.attachmentAdd.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_refused" }]);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
    expect(row.scanState).toBe("pending");
    const missing = await upload("Later.pdf", "application/pdf", null, PDF.length);
    expect(strip((await attach(missing)).data!.attachmentAdd.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_not_ready" }]);
  });

  // #55, C-09 of the security review: content sent with the upload link after the check never reaches colleagues.
  it("keep the checked content, also when the upload link is used again", async () => {
    const answer = await run(UPLOAD, { name: "Signed.pdf", mimeType: "application/pdf", size: String(PDF.length) });
    const ticket = answer.data!.uploadCreate.uploadTicket;
    expect((await store().fetch(ticket.uploadUrl, { method: "PUT", body: PDF, headers: ticket.headers })).status).toBe(200);
    const attachment = (await attach(ticket.fileId)).data!.attachmentAdd.attachment;
    const { storageKey } = await owner.fileObject.findUniqueOrThrow({ where: { id: ticket.fileId } });
    expect(storageKey).toBe(`${company.id}/checked/${ticket.fileId}`);

    // The link still works for a while: other content of the same size goes to the old key only.
    const swapped = new Uint8Array(PDF.length).fill(0x41);
    expect((await store().fetch(ticket.uploadUrl, { method: "PUT", body: swapped, headers: ticket.headers })).status).toBe(200);
    const download = await store().fetch(attachment.file.downloadUrl);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(PDF);

    // No row names the upload key any more, so the cleaning deletes it together with the file.
    await run(REMOVE, { id: attachment.id });
    await deleteUnkeptFiles(new Date(Date.now() + 1_000), { tenantId: company.id });
    await expect(store().read(`${company.id}/files/${ticket.fileId}`)).rejects.toBeInstanceOf(FileNotFoundError);
  });

  it("keep the upload of a file until its attachment commits, and delete it after", async () => {
    const fileId = await upload("Kept.pdf", "application/pdf", PDF);
    const uploadKey = `${company.id}/files/${fileId}`;
    // The store deletes, then the request fails, as a lost answer of S3 does. Inside the attachment this rolled it back
    // after the upload was gone, and the file could never be attached.
    const original = store().delete.bind(store());
    const remove = vi.spyOn(store(), "delete").mockImplementationOnce(async (key) => {
      await original(key);
      throw new Error("The answer of the file store was lost");
    });
    const answer = await attach(fileId);
    remove.mockRestore();
    // The attachment does no delete before its commit, so the failure does not reach it.
    expect(answer.errors).toBeUndefined();
    const attachment = answer.data!.attachmentAdd.attachment;
    expect(attachment.file.scanState).toBe("CLEAN");
    expect(new Uint8Array(await store().read(uploadKey))).toEqual(PDF);

    expect(await deliverChecked(fileId)).toBeGreaterThan(0);
    await expect(store().read(uploadKey)).rejects.toBeInstanceOf(FileNotFoundError);
    const download = await store().fetch(attachment.file.downloadUrl);
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(PDF);
  });

  // C-09 of the security review: the type check reads only the first bytes of a file.
  it("check a file from its size and first bytes, without reading all of it", async () => {
    const read = vi.spyOn(store(), "read");
    const fileId = await upload("Scan.pdf", "application/pdf", PDF);
    expect((await attach(fileId)).data!.attachmentAdd.errors).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    read.mockRestore();
  });

  it("are INTERNAL only, and reach only records in the person's range", async () => {
    const fileId = await upload("Plan.pdf", "application/pdf", PDF);
    expect(strip((await attach(fileId, founder, "CUSTOMER")).data!.attachmentAdd.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    // The customer belongs to the founder, so it is not one of the specialist's own records.
    expect(strip((await attach(fileId, specialist)).data!.attachmentAdd.errors)).toEqual([{ code: "NOT_FOUND", reason: null }]);
    expect((await run(LIST, { subject: subject() }, specialist)).data!.attachments.totalCount).toBe(0);
  });

  // S-01 of the security review: a file on a record needs the manage permission of the record.
  it("are added only by people who may change the record", async () => {
    const finance = await createLogin(owner, "Fred Finance");
    await addMember(owner, company.id, finance, "finance");
    const fileId = await upload("Statement.pdf", "application/pdf", PDF);
    // Finance reads customers, but does not change them.
    expect(strip((await attach(fileId, finance)).data!.attachmentAdd.errors)).toEqual([{ code: "NOT_FOUND", reason: null }]);
    const attachmentId = (await attach(fileId)).data!.attachmentAdd.attachment.id;
    expect((await run(LIST, { subject: subject() }, finance)).data!.attachments.totalCount).toBeGreaterThan(0);
    expect(strip((await run(REMOVE, { id: attachmentId }, finance)).data!.attachmentRemove.errors)).toEqual([{ code: "NOT_FOUND", reason: null }]);
  });

  // C-07 of the security review: a file id alone does not give the file. A file outside the range is an invalid id in
  // the input, as an unknown one is (#63, "Records outside the range" in docs/api/README.md).
  it("take only a file that the person uploaded, or one already on a record they reach", async () => {
    const ownCustomer = (await run("mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Sam's own" } }, specialist)).data!
      .customerSave.customer.id;
    const onOwn = (fileId: string) => run(ADD, { subject: { type: "CUSTOMER", id: ownCustomer }, fileId, visibility: "INTERNAL" }, specialist);
    const attached = await upload("Contract of others.pdf", "application/pdf", PDF);
    expect((await attach(attached)).data!.attachmentAdd.errors).toEqual([]);
    const pending = await upload("Pending of others.pdf", "application/pdf", PDF);
    expect(strip((await onOwn(attached)).data!.attachmentAdd.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    expect(strip((await onOwn(pending)).data!.attachmentAdd.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);

    // Their own upload works, and once it is on their record they may put it on another of their records.
    const answer = await run(UPLOAD, { name: "Mine.pdf", mimeType: "application/pdf", size: String(PDF.length) }, specialist);
    const ticket = answer.data!.uploadCreate.uploadTicket;
    await store().fetch(ticket.uploadUrl, { method: "PUT", body: PDF, headers: ticket.headers });
    expect((await onOwn(ticket.fileId)).data!.attachmentAdd.errors).toEqual([]);
    const lead = (await run("mutation($input: LeadInput!) { leadSave(input: $input) { lead { id } } }", { input: { sourceId: (await run("{ leadSources { id } }", {}, specialist)).data!.leadSources[0].id, contactName: "Sam's lead" } }, specialist)).data!
      .leadSave.lead.id;
    expect((await run(ADD, { subject: { type: "LEAD", id: lead }, fileId: ticket.fileId, visibility: "INTERNAL" }, specialist)).data!.attachmentAdd.errors).toEqual([]);
    // The owner reaches the specialist's customer, so the owner may reuse the file too.
    expect((await attach(ticket.fileId)).data!.attachmentAdd.errors).toEqual([]);
  });

  it("can be taken off, and a file attached nowhere is deleted by the next cleaning", async () => {
    const fileId = await upload("Old.pdf", "application/pdf", PDF);
    const attachmentId = (await attach(fileId)).data!.attachmentAdd.attachment.id;
    expect((await run(REMOVE, { id: attachmentId })).data!.attachmentRemove).toEqual({ deletedId: attachmentId, errors: [] });
    const key = (await owner.fileObject.findUniqueOrThrow({ where: { id: fileId } })).storageKey;
    await deleteUnkeptFiles(new Date(Date.now() + 1_000), { tenantId: company.id });
    await expect(store().read(key)).rejects.toBeInstanceOf(FileNotFoundError);
    expect((await owner.fileObject.findUniqueOrThrow({ where: { id: fileId } })).deletedAt).not.toBeNull();
  });
});

describe("uploads", () => {
  it("allow PDF, JPEG, PNG and HEIC, and documents for AI, up to 25 MB", async () => {
    const refusedType = await run(UPLOAD, { name: "photos.zip", mimeType: "application/zip", size: "10" });
    expect(strip(refusedType.data!.uploadCreate.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_refused" }]);
    const tooBig = await run(UPLOAD, { name: "huge.pdf", mimeType: "application/pdf", size: String(25 * 1024 * 1024 + 1) });
    expect(strip(tooBig.data!.uploadCreate.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_refused" }]);
    for (const mimeType of ["application/pdf", "image/jpeg", "image/png", "image/heic", DOCX, "text/plain", "text/markdown"]) {
      expect((await run(UPLOAD, { name: "file", mimeType, size: String(25 * 1024 * 1024) })).data!.uploadCreate.errors).toEqual([]);
    }
  });

  it("that are not attached within 24 hours are deleted; attached ones stay", async () => {
    const lonely = await upload("Forgotten.png", "image/png", PNG);
    const kept = await upload("Kept.pdf", "application/pdf", PDF);
    expect((await attach(kept)).data!.attachmentAdd.errors).toEqual([]);
    await deleteUnkeptFiles(new Date(Date.now() + 23 * HOUR_MS), { tenantId: company.id });
    expect((await owner.fileObject.findUniqueOrThrow({ where: { id: lonely } })).deletedAt).toBeNull();
    await deleteUnkeptFiles(new Date(Date.now() + 25 * HOUR_MS), { tenantId: company.id });
    expect((await owner.fileObject.findUniqueOrThrow({ where: { id: lonely } })).deletedAt).not.toBeNull();
    expect((await owner.fileObject.findUniqueOrThrow({ where: { id: kept } })).deletedAt).toBeNull();
    // A deleted upload can no longer be attached.
    expect(strip((await attach(lonely)).data!.attachmentAdd.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
  });

  it("of one company cannot be attached in another", async () => {
    const fileId = await upload("Private.pdf", "application/pdf", PDF);
    const otherFounder = await createLogin(owner, "Olga Other");
    const other = await createStaffCompany(owner, otherFounder);
    const otherCustomer = (
      await staff(other.slug, otherFounder.cookie, "mutation($input: CustomerInput!) { customerSave(input: $input) { customer { id } } }", { input: { kind: "PERSON", displayName: "Oscar" } })
    ).data!.customerSave.customer.id;
    const answer = await staff(other.slug, otherFounder.cookie, ADD, { subject: { type: "CUSTOMER", id: otherCustomer }, fileId, visibility: "INTERNAL" });
    expect(strip(answer.data!.attachmentAdd.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    expect(answer.data!.attachmentAdd.errors[0].field).toEqual(["fileId"]);
  });
});
