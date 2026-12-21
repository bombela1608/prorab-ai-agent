import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { createLogin, createStaffCompany } from "../../../test/staff";
import nextConfig from "../../../next.config";
import { createDatabase } from "@/platform/db";
import { newId } from "@/platform/ids";
import { log } from "@/platform/log";
import { withTenant } from "@/platform/tenancy";
import { DAY_MS, HOUR_MS } from "@/platform/time/units";
import { CREATED_EVENT } from "@/platform/transitions";
import { INVOICE_LINK_AFTER_END_DAYS, linkFor, linkKeys, LINK_REFERRER_POLICY, openLink, signLink, withoutLinkToken, type LinkKind } from "./index";
import { LINK_PAGES_SOURCE } from "./paths";

// PILOT-B4, fifth part (#416): signed links of quotes, invoices and visits. Done when 7, 8 and 9.

const owner = createDatabase(inject("ownerDatabaseUrl"));

const KEY_NEW = `new-1:${"n".repeat(43)}`;
const KEY_OLD = `old-1:${"o".repeat(43)}`;

let alpha: { id: string; slug: string };
let beta: { id: string; slug: string };
let locationId: string;
let customerId: string;
const records: Record<"quote" | "invoice" | "visit", string> = { quote: "", invoice: "", visit: "" };
const SENT = new Date("2027-03-01T15:00:00Z");
/** The last day of the quote. The location keeps the zone of a new company. */
const VALID_UNTIL = "2027-03-31";
const PAID = new Date("2027-04-01T10:00:00Z");
const VISIT_ENDS = new Date("2027-03-10T18:00:00Z");

/** The token of a link address: its last part. */
const tokenOf = (url: string) => new URL(url).pathname.split("/")[2];
const link = (kind: LinkKind, id: string, now: Date) => withTenant(alpha.id, (tx) => linkFor(tx, alpha, kind, id, now));
const open = (url: string, now: Date, slug = alpha.slug, keys = linkKeys()) => openLink(slug, new URL(url).pathname.split("/")[1], tokenOf(url), now, { keys });

/**
 * The history row `created` of a record made here directly, as every command that creates one writes it; the check of
 * transitions.test.ts that each record has exactly one may run in the same test run.
 */
async function withCreated<T extends { id: string }>(entityType: string, status: string, made: Promise<T>): Promise<T> {
  const row = await made;
  await owner.stateTransition.create({
    data: { id: newId(), tenantId: alpha.id, entityType, entityId: row.id, fromState: null, event: CREATED_EVENT, toState: status, actorType: "system", eventId: newId(), occurredAt: SENT },
  });
  return row;
}

afterAll(async () => {
  await owner.$disconnect();
});

beforeAll(async () => {
  alpha = await createStaffCompany(owner, await createLogin(owner, "Ada Alpha"));
  beta = await createStaffCompany(owner, await createLogin(owner, "Ben Beta"));
  locationId = (await owner.location.findFirstOrThrow({ where: { tenantId: alpha.id } })).id;
  customerId = newId();
  await owner.customer.create({ data: { id: customerId, tenantId: alpha.id, kind: "person", displayName: "Maria Perez" } });
  const money = { subtotal: BigInt(10_000), taxTotal: BigInt(0), total: BigInt(10_000), currency: "USD" };
  records.quote = (
    await withCreated(
      "quote",
      "sent",
      owner.quote.create({
        data: { id: newId(), tenantId: alpha.id, number: "Q-1", customerId, locationId, status: "sent", validUntil: new Date(`${VALID_UNTIL}T00:00:00Z`), sentAt: SENT, createdByType: "member", ...money },
      }),
    )
  ).id;
  records.invoice = (
    await withCreated(
      "invoice",
      "paid",
      owner.invoice.create({ data: { id: newId(), tenantId: alpha.id, number: "INV-1", customerId, kind: "standalone", status: "paid", issuedAt: SENT, balance: BigInt(0), ...money } }),
    )
  ).id;
  await owner.stateTransition.create({
    data: { id: newId(), tenantId: alpha.id, entityType: "invoice", entityId: records.invoice, fromState: "open", event: "paid_in_full", toState: "paid", actorType: "system", eventId: newId(), occurredAt: PAID },
  });
  records.visit = (
    await withCreated(
      "appointment",
      "scheduled",
      owner.appointment.create({ data: { id: newId(), tenantId: alpha.id, kind: "on_premises", status: "scheduled", startsAt: new Date(VISIT_ENDS.getTime() - HOUR_MS), endsAt: VISIT_ENDS, locationId } }),
    )
  ).id;
});

describe("signed links", () => {
  // Done when 7.
  it("answer not found for a changed character and for the link of alpha on the host of beta", async () => {
    const url = (await link("q", records.quote, SENT))!;
    expect(url).toMatch(new RegExp(`^https?://${alpha.slug}\\.[^/]+/q/[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$`));
    expect(await open(url, SENT)).toEqual({ tenantId: alpha.id, kind: "q", recordId: records.quote, ended: false });
    const token = tokenOf(url);
    const last = token.at(-1) === "A" ? "B" : "A";
    expect(await openLink(alpha.slug, "q", `${token.slice(0, -1)}${last}`, SENT)).toBeNull();
    const middle = Math.floor(token.indexOf(".") / 2);
    expect(await openLink(alpha.slug, "q", `${token.slice(0, middle)}${token[middle] === "A" ? "B" : "A"}${token.slice(middle + 1)}`, SENT)).toBeNull();
    expect(await open(url, SENT, beta.slug)).toBeNull();
    expect(await openLink(alpha.slug, "i", token, SENT)).toBeNull();
    expect(await openLink("nobody-has-this-slug", "q", token, SENT)).toBeNull();
  });

  // Done when 8.
  it("of a quote stop after its last day, and of an invoice 90 days after it is paid", async () => {
    const quote = (await link("q", records.quote, SENT))!;
    const lastEvening = new Date(`${VALID_UNTIL}T23:00:00Z`);
    expect(await open(quote, new Date(lastEvening.getTime() - DAY_MS))).not.toBeNull();
    expect(await open(quote, new Date(lastEvening.getTime() + 2 * DAY_MS))).toBeNull();

    const invoice = (await link("i", records.invoice, PAID))!;
    expect(await open(invoice, new Date(PAID.getTime() + (INVOICE_LINK_AFTER_END_DAYS - 1) * DAY_MS))).not.toBeNull();
    expect(await open(invoice, new Date(PAID.getTime() + (INVOICE_LINK_AFTER_END_DAYS + 1) * DAY_MS))).toBeNull();
    expect(await link("i", records.invoice, new Date(PAID.getTime() + (INVOICE_LINK_AFTER_END_DAYS + 1) * DAY_MS))).toBeNull();
  });

  it("of a visit stop after its end and after its link_version is raised", async () => {
    const before = new Date(VISIT_ENDS.getTime() - 2 * HOUR_MS);
    const visit = (await link("v", records.visit, before))!;
    expect(await open(visit, before)).not.toBeNull();
    expect(await open(visit, new Date(VISIT_ENDS.getTime() + 1))).toBeNull();
    await owner.appointment.update({ where: { id: records.visit }, data: { linkVersion: { increment: 1 } } });
    expect(await open(visit, before)).toBeNull();
    expect(await open((await link("v", records.visit, before))!, before)).not.toBeNull();
  });

  // Review of #520: a link ends with its record as it is now, not only with the end written into the token.
  it("end with the record as it is now: a shortened quote, an invoice paid after the link was made, a visit ended sooner", async () => {
    const shortQuote = await withCreated(
      "quote",
      "sent",
      owner.quote.create({
        data: { id: newId(), tenantId: alpha.id, number: "Q-3", customerId, locationId, status: "sent", validUntil: new Date(`${VALID_UNTIL}T00:00:00Z`), sentAt: SENT, createdByType: "member", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD" },
      }),
    );
    const quote = (await link("q", shortQuote.id, SENT))!;
    await owner.quote.update({ where: { id: shortQuote.id }, data: { validUntil: new Date("2027-03-05T00:00:00Z") } });
    expect(await open(quote, new Date("2027-03-10T12:00:00Z"))).toBeNull();

    const unpaid = await withCreated(
      "invoice",
      "open",
      owner.invoice.create({
        data: { id: newId(), tenantId: alpha.id, number: "INV-2", customerId, kind: "standalone", status: "open", issuedAt: SENT, balance: BigInt(100), subtotal: BigInt(100), taxTotal: BigInt(0), total: BigInt(100), currency: "USD" },
      }),
    );
    const invoice = (await link("i", unpaid.id, SENT))!;
    await owner.invoice.update({ where: { id: unpaid.id }, data: { status: "paid", balance: BigInt(0) } });
    await owner.stateTransition.create({
      data: { id: newId(), tenantId: alpha.id, entityType: "invoice", entityId: unpaid.id, fromState: "open", event: "paid_in_full", toState: "paid", actorType: "system", eventId: newId(), occurredAt: PAID },
    });
    expect(await open(invoice, new Date(PAID.getTime() + (INVOICE_LINK_AFTER_END_DAYS + 1) * DAY_MS))).toBeNull();

    const visitRow = await withCreated(
      "appointment",
      "scheduled",
      owner.appointment.create({ data: { id: newId(), tenantId: alpha.id, kind: "on_premises", status: "scheduled", startsAt: new Date(VISIT_ENDS.getTime() - HOUR_MS), endsAt: VISIT_ENDS, locationId } }),
    );
    const before = new Date(VISIT_ENDS.getTime() - 2 * HOUR_MS);
    const visit = (await link("v", visitRow.id, before))!;
    await owner.appointment.update({ where: { id: visitRow.id }, data: { startsAt: new Date(before.getTime() - 2 * HOUR_MS), endsAt: new Date(before.getTime() - HOUR_MS) } });
    expect(await open(visit, before)).toBeNull();
  });

  // Done when 9.
  it("signed with the old key work during a key change, and stop when the old key is removed", async () => {
    const token = signLink({ tenantId: alpha.id, kind: "q", recordId: records.quote, linkVersion: 1, expiresAt: new Date(SENT.getTime() + DAY_MS) }, linkKeys(KEY_OLD))!;
    const url = `https://${alpha.slug}.example/q/${token}`;
    expect(await open(url, SENT, alpha.slug, linkKeys(KEY_OLD))).not.toBeNull();
    expect(await open(url, SENT, alpha.slug, linkKeys(`${KEY_NEW},${KEY_OLD}`))).not.toBeNull();
    expect(await open(url, SENT, alpha.slug, linkKeys(KEY_NEW))).toBeNull();
    // New links use the newest key, the first one.
    const fresh = signLink({ tenantId: alpha.id, kind: "q", recordId: records.quote, linkVersion: 1, expiresAt: new Date(SENT.getTime() + DAY_MS) }, linkKeys(`${KEY_NEW},${KEY_OLD}`))!;
    expect(await open(`https://x.example/q/${fresh}`, SENT, alpha.slug, linkKeys(KEY_NEW))).not.toBeNull();
  });

  it("are made only after a quote is sent", async () => {
    const draft = await withCreated(
      "quote",
      "draft",
      owner.quote.create({
        data: { id: newId(), tenantId: alpha.id, number: "Q-2", customerId, locationId, status: "draft", validUntil: new Date(`${VALID_UNTIL}T00:00:00Z`), createdByType: "member", subtotal: BigInt(0), taxTotal: BigInt(0), total: BigInt(0), currency: "USD" },
      }),
    );
    expect(await link("q", draft.id, SENT)).toBeNull();
  });

  it("are written to logs without their token, and their pages send no referrer", async () => {
    const url = (await link("q", records.quote, SENT))!;
    const path = new URL(url).pathname;
    expect(withoutLinkToken(`GET ${path} 200`)).toBe("GET /q/[token] 200");
    const written = vi.spyOn(console, "log").mockImplementation(() => undefined);
    log.info("page", { path });
    expect(written.mock.calls[0][0]).not.toContain(tokenOf(url));
    expect(written.mock.calls[0][0]).toContain("/q/[token]");
    written.mockRestore();

    const rules = await nextConfig.headers!();
    const linkRule = rules.findLast((rule) => rule.headers.some((header) => header.key === "Referrer-Policy"));
    expect(linkRule).toMatchObject({ source: LINK_PAGES_SOURCE, headers: [{ key: "Referrer-Policy", value: LINK_REFERRER_POLICY }] });
    expect(LINK_REFERRER_POLICY).toBe("no-referrer");
  });
});
