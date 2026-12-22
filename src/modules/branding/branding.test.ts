import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase } from "@/platform/db";
import { fileStore } from "@/platform/files";
import type { FakeFileStore } from "@/platform/files/fake";
import { addMember, createLogin, createStaffCompany, staff, type TestLogin } from "../../../test/staff";
import { LOGO_MAX_BYTES, textOnColor } from "./rules";

// PILOT-B4, the branding part of #418 (#423): the look of a company through the staff GraphQL endpoint as the settings
// page uses it. Files are the fake store in memory.
process.env.FILES_ADAPTER = "fake";

const owner = createDatabase(inject("ownerDatabaseUrl"));

const UPLOAD = "mutation($name: String!, $mimeType: String!, $size: BigInt!) { uploadCreate(name: $name, mimeType: $mimeType, size: $size) { uploadTicket { fileId uploadUrl headers } errors { code reason } } }";
const BRANDING = "displayName logo { id name } primaryColor emailSender";
const READ = `query { branding { ${BRANDING} } }`;
const SAVE = `mutation($input: BrandingInput!) { brandingSave(input: $input) { branding { ${BRANDING} } errors { code reason field } } }`;

/** The first bytes of a PNG and of a JPEG file, then filler. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 1, 2, 3, 4]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const TEXT = new TextEncoder().encode("this is not a picture at all");

let founder: TestLogin;
let specialist: TestLogin;
let company: { id: string; slug: string; legalName: string };
const store = () => fileStore() as FakeFileStore;
const run = (query: string, variables: Record<string, unknown> = {}, login = founder) => staff(company.slug, login.cookie, query, variables);
const save = (input: Record<string, unknown>, login = founder) => run(SAVE, { input }, login);
const strip = (errors: { code: string; reason?: string | null; field?: string[] | null }[]) => errors.map(({ code, reason }) => ({ code, reason: reason ?? null }));

/** Uploads content with an upload link, as the browser does, and returns the id of the file. */
async function upload(name: string, mimeType: string, content: Uint8Array, login = founder) {
  const answer = await run(UPLOAD, { name, mimeType, size: String(content.length) }, login);
  expect(answer.data!.uploadCreate.errors).toEqual([]);
  const ticket = answer.data!.uploadCreate.uploadTicket;
  expect((await store().fetch(ticket.uploadUrl, { method: "PUT", body: content, headers: ticket.headers })).status).toBe(200);
  return ticket.fileId as string;
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  founder = await createLogin(owner, "Bea Brand");
  specialist = await createLogin(owner, "Sam Special");
  const created = await createStaffCompany(owner, founder);
  const { legalName } = await owner.tenant.findUniqueOrThrow({ where: { id: created.id }, select: { legalName: true } });
  company = { ...created, legalName };
  await addMember(owner, company.id, specialist, "specialist");
});

describe("branding", () => {
  it("is the legal name, no logo and no color before anything is saved", async () => {
    const answer = await run(READ);
    expect(answer.errors).toBeUndefined();
    expect(answer.data!.branding).toEqual({ displayName: company.legalName, logo: null, primaryColor: null, emailSender: null });
  });

  it("saves the name, a PNG logo and the color, and keeps the logo", async () => {
    const logo = await upload("logo.png", "image/png", PNG);
    const answer = (await save({ displayName: "  Bright Windows  ", logoFileId: logo, primaryColor: "#1f6feb" })).data!.brandingSave;
    expect(answer.errors).toEqual([]);
    expect(answer.branding).toMatchObject({ displayName: "Bright Windows", logo: { id: logo, name: "logo.png" }, primaryColor: "#1F6FEB" });
    const file = await owner.fileObject.findUniqueOrThrow({ where: { id: logo } });
    expect(file).toMatchObject({ scanState: "clean", retentionUntil: null });
    // Sending the same logo again keeps it; leaving the color out removes it.
    const again = (await save({ displayName: "Bright Windows", logoFileId: logo })).data!.brandingSave;
    expect(again.errors).toEqual([]);
    expect(again.branding).toMatchObject({ logo: { id: logo }, primaryColor: null });
    expect((await run(READ)).data!.branding).toMatchObject({ displayName: "Bright Windows", logo: { id: logo } });
  });

  it("takes a JPEG logo and marks the replaced logo for cleaning", async () => {
    const first = (await run(READ)).data!.branding.logo?.id ?? (await upload("first.png", "image/png", PNG));
    expect((await save({ displayName: "Bright Windows", logoFileId: first })).data!.brandingSave.errors).toEqual([]);
    const jpeg = await upload("logo.jpg", "image/jpeg", JPEG);
    const answer = (await save({ displayName: "Bright Windows", logoFileId: jpeg })).data!.brandingSave;
    expect(answer.errors).toEqual([]);
    expect(answer.branding.logo).toMatchObject({ id: jpeg });
    const old = await owner.fileObject.findUniqueOrThrow({ where: { id: first } });
    expect(old.retentionUntil).not.toBeNull();
    // Removing the logo marks it for cleaning too.
    const removed = (await save({ displayName: "Bright Windows" })).data!.brandingSave;
    expect(removed.branding.logo).toBeNull();
    expect((await owner.fileObject.findUniqueOrThrow({ where: { id: jpeg } })).retentionUntil).not.toBeNull();
  });

  it("refuses an empty or long name and a wrong color", async () => {
    const empty = (await save({ displayName: "   " })).data!.brandingSave;
    expect(strip(empty.errors)).toEqual([{ code: "VALIDATION", reason: "required" }]);
    const long = (await save({ displayName: "x".repeat(201) })).data!.brandingSave;
    expect(strip(long.errors)).toEqual([{ code: "VALIDATION", reason: "too_long" }]);
    // The name goes into email headers and PDFs (#418): no line breaks or other control characters.
    for (const name of ["Acme\r\nBcc: x@evil.test", "Acme\u0000", "Acme\tWindows", "Acme\u007f"]) {
      expect(strip((await save({ displayName: name })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "control_characters" }]);
    }
    // The name is the sender name of the emails of the company: with @ it could look like another address (#571).
    for (const name of ["billing@bank.example", "Acme @ Seattle"]) {
      expect(strip((await save({ displayName: name })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "email_sign" }]);
    }
    const color = (await save({ displayName: "Bright", primaryColor: "blue" })).data!.brandingSave;
    expect(color.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["input", "primaryColor"] }]);
  });

  it("refuses SVG, a file over 1 MB, a file whose bytes are not a picture, and someone else's file", async () => {
    // SVG can carry scripts, so it cannot even be uploaded.
    const svg = (await run(UPLOAD, { name: "logo.svg", mimeType: "image/svg+xml", size: "40" })).data!.uploadCreate;
    expect(svg.uploadTicket).toBeNull();
    expect(svg.errors.length).toBeGreaterThan(0);
    // A PDF can be uploaded, but it is not a logo.
    const pdf = await upload("logo.pdf", "application/pdf", new TextEncoder().encode("%PDF-1.4 not a logo"));
    expect(strip((await save({ displayName: "Bright", logoFileId: pdf })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "wrong_type" }]);

    const big = new Uint8Array(LOGO_MAX_BYTES + 1);
    big.set(PNG);
    const large = await upload("big.png", "image/png", big);
    expect(strip((await save({ displayName: "Bright", logoFileId: large })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "too_large" }]);

    // A file declared at 1 MB whose real content is larger: the store refuses the upload link, and content that gets
    // there anyway (a store that does not check the length) is refused by the size check of the server.
    const declared = (await run(UPLOAD, { name: "liar.png", mimeType: "image/png", size: String(LOGO_MAX_BYTES) })).data!.uploadCreate.uploadTicket;
    const real = new Uint8Array(LOGO_MAX_BYTES * 2);
    real.set(PNG);
    expect((await store().fetch(declared.uploadUrl, { method: "PUT", body: real, headers: declared.headers })).status).toBe(403);
    expect(strip((await save({ displayName: "Bright", logoFileId: declared.fileId })).data!.brandingSave.errors)).toEqual([{ code: "GUARD_FAILED", reason: "file_not_ready" }]);
    const { storageKey } = await owner.fileObject.findUniqueOrThrow({ where: { id: declared.fileId } });
    await store().write({ key: storageKey, content: real, contentType: "image/png" });
    expect(strip((await save({ displayName: "Bright", logoFileId: declared.fileId })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "not_matching" }]);

    const fake = await upload("fake.png", "image/png", TEXT);
    expect(strip((await save({ displayName: "Bright", logoFileId: fake })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "not_matching" }]);

    // A file the specialist uploaded is not the owner's to use.
    const theirs = await upload("theirs.png", "image/png", PNG, specialist);
    expect(strip((await save({ displayName: "Bright", logoFileId: theirs })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
    expect(strip((await save({ displayName: "Bright", logoFileId: "not-an-id" })).data!.brandingSave.errors)).toEqual([{ code: "VALIDATION", reason: "invalid" }]);
  });

  it("is read by everyone in the company and changed only with tenant.manage", async () => {
    expect((await run(READ, {}, specialist)).data!.branding.displayName).toBeTruthy();
    const answer = await save({ displayName: "Not mine" }, specialist);
    expect(answer.errors?.[0]?.extensions?.code ?? answer.data?.brandingSave?.errors?.[0]?.code).toBe("FORBIDDEN");
  });
});

describe("text on the main color", () => {
  it("is light on a dark color and dark on a light one", () => {
    expect(textOnColor("#1F6FEB")).toBe("light");
    expect(textOnColor("#000000")).toBe("light");
    expect(textOnColor("#FFD43B")).toBe("dark");
    expect(textOnColor("#FFFFFF")).toBe("dark");
  });
});
