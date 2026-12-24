import { z } from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { addressSaved, sameAddress } from "@/modules/company/address-saved";
import { addressSchema } from "@/modules/company/location-input";
import { defineCommand, ok, refused, refusedWith, RefusedError, type CommandResult, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter, type ScopeFilter } from "@/platform/permissions";
import { lockCurrency } from "@/platform/tenancy";
import { LEAD, transition, type TransitionData } from "@/platform/transitions";
import { createLead } from "./new-lead";
import { mergedCustomerError } from "./merged";
import { customersInRange, isNoteSubject, leadsInRange, NOTE_SUBJECTS, subjectLabel } from "./queries";
import { CRM_NAME_MAX, CRM_TEXT_MAX, DEFAULT_PIPELINE, DEFAULT_SOURCES, DEFAULT_STAGES, DISQUALIFY_REASONS, QUOTED_STAGE, normalContact, normalContactEmail, normalPhone } from "./rules";
import { PENDING_STATUSES } from "@/modules/finance/rules";

// Commands of customers, leads and notes: MVP-B6 in docs/milestones/mvp/backend.md. Each returns the id of its record;
// the resolver reads it after the change.

const id = z.uuid();
const version = z.number().int().nullish();
const money = z.object({ amount: z.bigint(), currency: z.string() });

const notFound = (what: string): UserError => ({ code: "NOT_FOUND", message: `No ${what} has this id.`, field: ["id"] });
const invalid = (field: string[], message: string, reason = "invalid"): UserError => ({ code: "VALIDATION", reason, message, field });
const versionOld = (current: unknown, what: string) => refusedWith(current, { code: "CONFLICT", reason: "version_old", message: `The ${what} was changed in the meantime.` });

async function companyOf(scope: CommandScope) {
  await lockCurrency(scope.tx, scope.tenantId);
  return scope.tx.tenant.findUniqueOrThrow({ where: { id: scope.tenantId }, select: { currency: true, country: true } });
}

/** The membership that acts: the actor of a member's request. Null for the system. */
const memberOf = (scope: CommandScope) => (scope.actor.type === "member" ? scope.actor.id : null);

/** What a new company gets: one pipeline with the stages New to Lost, and the five sources. MVP-B6, decided. */
export async function setUpCrm(scope: CommandScope): Promise<void> {
  const { tx, tenantId, now } = scope;
  const pipelineId = newId();
  await tx.pipeline.create({ data: { id: pipelineId, tenantId, name: DEFAULT_PIPELINE, isDefault: true, createdAt: now, updatedAt: now } });
  await tx.pipelineStage.createMany({
    data: DEFAULT_STAGES.map((stage, position) => ({ id: newId(), tenantId, pipelineId, name: stage.name, position, leadStatus: stage.leadStatus, createdAt: now, updatedAt: now })),
  });
  // One millisecond apart, so the sources keep their order: the list reads them by creation.
  await tx.leadSource.createMany({
    data: DEFAULT_SOURCES.map((source, index) => ({ id: newId(), tenantId, name: source.name, kind: source.kind, createdAt: new Date(now.getTime() + index), updatedAt: now })),
  });
}

/** The owner of a new record: the person, if their range is "own", so the record stays visible to them. */
async function ownerFor(scope: CommandScope, filter: ScopeFilter, ownerId: string | null | undefined): Promise<string | null | UserError> {
  if (filter.scope === "OWN") return filter.membershipId ?? memberOf(scope);
  if (!ownerId) return null;
  const member = await scope.tx.membership.count({ where: { id: ownerId, status: "active" } });
  return member > 0 ? ownerId : invalid(["input", "ownerId"], "The owner is not an active member.");
}

const isError = (value: unknown): value is UserError => typeof value === "object" && value !== null && "code" in value && "message" in value;

// ---------------------------------------------------------------------------------------------------------------------
// Customers

const contactInput = z.object({ id: id.nullish(), name: z.string().nullish(), kind: z.enum(["PHONE", "EMAIL", "MESSENGER"]), value: z.string(), isPrimary: z.boolean().nullish() });
const addressInput = z.object({ id: id.nullish(), label: z.string().nullish(), address: addressSchema, accessNotes: z.string().nullish() });
const customerInput = z.object({
  kind: z.enum(["PERSON", "COMPANY"]),
  displayName: z.string(),
  contacts: z.array(contactInput).nullish(),
  addresses: z.array(addressInput).nullish(),
  ownerId: id.nullish(),
  locale: z.string().nullish(),
  custom: z.record(z.string(), z.unknown()).nullish(),
});

type Contact = { kind: string; value: string; valueNormalized: string; name: string | null; isPrimary: boolean };

/** The contacts of an input, normalized, with one primary per kind: the marked one, else the first. */
function contactsOf(input: z.infer<typeof contactInput>[], country: string): Contact[] | UserError[] {
  const errors: UserError[] = [];
  const contacts: Contact[] = [];
  input.forEach((contact, index) => {
    const kind = contact.kind.toLowerCase();
    const valueNormalized = normalContact(kind, contact.value, country);
    if (!valueNormalized) {
      errors.push(invalid(["input", "contacts", String(index), "value"], kind === "phone" ? "This is not a phone number." : kind === "email" ? "This is not an email address." : "Enter the contact."));
      return;
    }
    if (contacts.some((other) => other.kind === kind && other.valueNormalized === valueNormalized)) return;
    contacts.push({ kind, value: contact.value.trim(), valueNormalized, name: contact.name?.trim() || null, isPrimary: Boolean(contact.isPrimary) });
  });
  if (errors.length > 0) return errors;
  for (const kind of new Set(contacts.map((contact) => contact.kind))) {
    const ofKind = contacts.filter((contact) => contact.kind === kind);
    const primary = ofKind.find((contact) => contact.isPrimary) ?? ofKind[0];
    for (const contact of ofKind) contact.isPrimary = contact === primary;
  }
  return contacts;
}

/**
 * The other customer that has one of these phones or emails, or null. In the range of the person, the refusal carries
 * that customer; outside it, only the reason.
 */
async function knownCustomer(scope: CommandScope, contacts: readonly { kind: string; valueNormalized: string }[], exceptId: string | null, range: Prisma.CustomerWhereInput = {}) {
  const reachable = contacts.filter((contact) => contact.kind === "phone" || contact.kind === "email");
  if (reachable.length === 0) return null;
  return scope.tx.customer.findFirst({
    where: {
      AND: [range],
      archivedAt: null,
      mergedIntoId: null,
      ...(exceptId ? { id: { not: exceptId } } : {}),
      contacts: { some: { OR: reachable.map((contact) => ({ kind: contact.kind, valueNormalized: contact.valueNormalized })) } },
    },
    select: { id: true, ownerMembershipId: true },
  });
}

/**
 * CONFLICT `customer_known`, with the other customer when the person may read it: in their range of customer.read, which
 * also reaches customers through their orders and visits (#124). Without customer.read, only the reason.
 */
async function customerKnownRefusal(scope: CommandScope, known: { id: string; ownerMembershipId: string | null }): Promise<CommandResult<never>> {
  const error: UserError = { code: "CONFLICT", reason: "customer_known", message: "This phone or email belongs to another customer.", field: ["input", "contacts"] };
  const visible = scope.can("customer.read") && (await scope.tx.customer.count({ where: { AND: [{ id: known.id }, customersInRange(scopeFilter(scope, "customer.read"))] } })) > 0;
  return visible ? refusedWith({ id: known.id }, error) : refused(error);
}

async function writeContacts(scope: CommandScope, customerId: string, contacts: Contact[]) {
  const { tx, tenantId, now } = scope;
  await tx.customerContact.deleteMany({ where: { customerId } });
  await tx.customerContact.createMany({ data: contacts.map((contact) => ({ id: newId(), tenantId, customerId, ...contact, createdAt: now, updatedAt: now })) });
  // A portal login made with an email that the office removed is disabled and its sessions end, so a wrong email does
  // not keep access to the customer (PILOT-B7, decided in #389). Cost: one update by the index of the customer.
  const emails = contacts.filter((contact) => contact.kind === "email").map((contact) => contact.valueNormalized);
  await tx.customerAccount.updateMany({ where: { customerId, disabledAt: null, email: { notIn: emails } }, data: { disabledAt: now, sessionsEndedAt: now, updatedAt: now } });
  // An email that the office adds back, as after a mistake, enables its login again; its old sessions stay ended (#663).
  // Removing the email is the only way a login is disabled today. Cost: one update by the index of the customer.
  await tx.customerAccount.updateMany({ where: { customerId, disabledAt: { not: null }, email: { in: emails } }, data: { disabledAt: null, updatedAt: now } });
}

/**
 * Creates or changes a customer with their contacts and addresses. Phones are stored as E.164, emails in lower case.
 * A phone or email of another customer gives CONFLICT `customer_known`. Addresses left out of the input are archived,
 * because orders keep pointing to them.
 */
export const saveCustomer = defineCommand({
  name: "customer.save",
  permission: "customer.manage",
  input: z.object({ id: id.nullish(), input: customerInput, version }),
  async run(scope, { id: customerId, input, version: seen }) {
    const { tx, tenantId, now } = scope;
    const { country } = await companyOf(scope);
    const filter = scopeFilter(scope, "customer.manage");
    const displayName = input.displayName.trim();
    const errors: UserError[] = [];
    if (!displayName) errors.push(invalid(["input", "displayName"], "Enter the name.", "required"));
    else if (displayName.length > CRM_NAME_MAX) errors.push(invalid(["input", "displayName"], "The name is too long.", "too_long"));
    const contacts = contactsOf(input.contacts ?? [], country);
    if (contacts.length > 0 && isError(contacts[0])) errors.push(...(contacts as UserError[]));
    (input.addresses ?? []).forEach((address, index) => {
      if ((address.accessNotes ?? "").length > CRM_TEXT_MAX) errors.push(invalid(["input", "addresses", String(index), "accessNotes"], "The notes are too long.", "too_long"));
    });
    if (errors.length > 0) return refused(...errors);
    const cleanContacts = contacts as Contact[];

    let current = null;
    if (customerId) {
      current = await tx.customer.findFirst({ where: { AND: [{ id: customerId }, customersInRange(filter)] } });
      if (!current) return refused(notFound("customer"));
      if (seen != null && seen !== current.version) return versionOld(current, "customer");
    }
    // Only a phone or email new to this customer is checked: a customer that shares one with a customer of another range,
    // as qualifying a lead can make, still saves its own contacts (#124, decided by team in owner's absence).
    const had = customerId ? await tx.customerContact.findMany({ where: { customerId }, select: { kind: true, valueNormalized: true } }) : [];
    const fresh = cleanContacts.filter((contact) => !had.some((old) => old.kind === contact.kind && old.valueNormalized === contact.valueNormalized));
    const known = await knownCustomer(scope, fresh, customerId ?? null);
    if (known) return customerKnownRefusal(scope, known);
    const owner = current ? (input.ownerId === undefined || filter.scope === "OWN" ? current.ownerMembershipId : await ownerFor(scope, filter, input.ownerId)) : await ownerFor(scope, filter, input.ownerId);
    if (isError(owner)) return refused(owner);

    const data = { kind: input.kind.toLowerCase(), displayName, ownerMembershipId: owner, locale: input.locale ?? null, ...(input.custom ? { custom: input.custom as object } : {}), updatedAt: now };
    const savedId = customerId ?? newId();
    if (current) await tx.customer.update({ where: { id: savedId }, data: { ...data, version: { increment: 1 } } });
    else await tx.customer.create({ data: { id: savedId, tenantId, ...data, createdAt: now } });
    if (input.contacts) await writeContacts(scope, savedId, cleanContacts);
    if (input.addresses) {
      const keep = input.addresses.flatMap((address) => (address.id ? [address.id] : []));
      await tx.customerAddress.updateMany({ where: { customerId: savedId, archivedAt: null, id: { notIn: keep } }, data: { archivedAt: now, updatedAt: now } });
      for (const address of input.addresses) {
        const fields = { label: address.label?.trim() || null, address: address.address, accessNotes: address.accessNotes?.trim() || null, updatedAt: now };
        const existing = address.id ? await tx.customerAddress.findFirst({ where: { id: address.id, customerId: savedId } }) : null;
        if (existing) {
          await tx.customerAddress.update({ where: { id: existing.id }, data: { ...fields, archivedAt: null, version: { increment: 1 } } });
          if (!sameAddress(existing.address, fields.address)) await addressSaved(scope, { type: "customer_address", id: existing.id });
        } else {
          const addressId = newId();
          await tx.customerAddress.create({ data: { id: addressId, tenantId, customerId: savedId, ...fields, createdAt: now } });
          await addressSaved(scope, { type: "customer_address", id: addressId });
        }
      }
    }
    return ok({ id: savedId });
  },
});

/**
 * Archives a customer. Archived customers are not in lists, search or choices; their page and documents stay.
 * Open orders and unpaid invoices refuse it with `customer_in_use`.
 */
export const archiveCustomer = defineCommand({
  name: "customer.archive",
  permission: "customer.manage",
  input: z.object({ id, version }),
  async run(scope, { id: customerId, version: seen }) {
    const current = await scope.tx.customer.findFirst({ where: { AND: [{ id: customerId }, customersInRange(scopeFilter(scope, "customer.manage"))] } });
    if (!current) return refused(notFound("customer"));
    if (seen != null && seen !== current.version) return versionOld(current, "customer");
    const inUse = await customerInUse(scope, customerId);
    if (inUse) return refusedWith(current, { code: "GUARD_FAILED", reason: "customer_in_use", message: "The customer has open orders or unpaid invoices." });
    if (!current.archivedAt) await scope.tx.customer.update({ where: { id: customerId }, data: { archivedAt: scope.now, updatedAt: scope.now, version: { increment: 1 } } });
    return ok({ id: customerId });
  },
});

/** An order in one of these statuses is over: every other status keeps its customer in use, a completed order too. */
const ENDED_ORDER_STATUSES = ["closed", "cancelled"];

/**
 * Open orders and invoices still to issue or to pay keep a customer in use (MVP-B6, with the invoices of MVP-B8). A
 * draft counts too: archived, its customer could still get it issued.
 */
async function customerInUse(scope: CommandScope, customerId: string): Promise<boolean> {
  const [orders, invoices] = await Promise.all([
    scope.tx.salesOrder.count({ where: { customerId, status: { notIn: ENDED_ORDER_STATUSES } } }),
    scope.tx.invoice.count({ where: { customerId, status: { in: PENDING_STATUSES } } }),
  ]);
  return orders + invoices > 0;
}

/**
 * The customer with the phone or email of a lead, or a new one made from the lead, as qualifying links it.
 * Archived and merged customers are not matched, and neither are customers outside the person's range of
 * customer.read: the lead would show them. Then two customers can share a phone, one per range (#124).
 */
export async function customerForLead(scope: CommandScope, lead: { contactName: string | null; contactPhone: string | null; contactEmail: string | null; ownerMembershipId: string | null }): Promise<string> {
  const contacts = [
    ...(lead.contactPhone ? [{ kind: "phone", value: lead.contactPhone, valueNormalized: lead.contactPhone }] : []),
    ...(lead.contactEmail ? [{ kind: "email", value: lead.contactEmail, valueNormalized: lead.contactEmail }] : []),
  ];
  const known = scope.can("customer.read") ? await knownCustomer(scope, contacts, null, customersInRange(scopeFilter(scope, "customer.read"))) : null;
  if (known) return known.id;
  const customerId = newId();
  const { tx, tenantId, now } = scope;
  await tx.customer.create({
    data: { id: customerId, tenantId, kind: "person", displayName: lead.contactName ?? lead.contactPhone ?? lead.contactEmail ?? "", ownerMembershipId: lead.ownerMembershipId, createdAt: now, updatedAt: now },
  });
  await writeContacts(scope, customerId, contacts.map((contact) => ({ ...contact, name: null, isPrimary: true })));
  return customerId;
}

/**
 * The customer of a booking in the chat (PILOT-B3), with the address of the visit. A verified customer of the chat gets
 * the order: their name and contacts stay, and the address is added. Otherwise a new customer is always made, and
 * `known` names the customer that has the same phone or email, so the office can merge them; nothing is added to it.
 * Cost: one read of the known customer, the inserts of the customer, contacts and address.
 */
export async function customerFromChat(
  scope: CommandScope,
  input: { verifiedCustomerId: string | null; name: string; phone: string; email: string | null; address: Record<string, unknown> | null },
): Promise<{ customerId: string; addressId: string | null; known: string | null }> {
  const { tx, tenantId, now } = scope;
  const addAddress = async (customerId: string) => {
    if (!input.address) return null;
    const addressId = newId();
    await tx.customerAddress.create({ data: { id: addressId, tenantId, customerId, address: input.address as object, createdAt: now, updatedAt: now } });
    return addressId;
  };
  if (input.verifiedCustomerId) return { customerId: input.verifiedCustomerId, addressId: await addAddress(input.verifiedCustomerId), known: null };
  const contacts = [
    { kind: "phone", value: input.phone, valueNormalized: input.phone },
    ...(input.email ? [{ kind: "email", value: input.email, valueNormalized: input.email }] : []),
  ];
  const known = await knownCustomer(scope, contacts, null);
  const customerId = newId();
  await tx.customer.create({ data: { id: customerId, tenantId, kind: "person", displayName: input.name, createdAt: now, updatedAt: now } });
  await writeContacts(scope, customerId, contacts.map((contact) => ({ ...contact, name: null, isPrimary: true })));
  return { customerId, addressId: await addAddress(customerId), known: known?.id ?? null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Leads

/**
 * The stage "Quoted" of a pipeline, made the first time a quote of one of its leads is sent (PILOT-B4): before the
 * first "Won" stage, or last without one. A pipeline that has a stage for `quoted` already, under any name, keeps it.
 * New companies get the stage with DEFAULT_STAGES. Returns the stage for `quoted`.
 */
export async function ensureQuotedStage(scope: CommandScope, pipelineId: string): Promise<{ id: string }> {
  await scope.tx.$executeRaw`select 1 from pipeline where id = ${pipelineId}::uuid for update`;
  const stages = await scope.tx.pipelineStage.findMany({ where: { pipelineId }, orderBy: { position: "asc" } });
  const existing = stages.find((stage) => stage.leadStatus === QUOTED_STAGE.leadStatus);
  if (existing) return existing;
  const position = stages.find((stage) => stage.leadStatus === "won")?.position ?? (stages.at(-1)?.position ?? -1) + 1;
  const names = new Set(stages.map((stage) => stage.name));
  let name: string = QUOTED_STAGE.name;
  for (let number = 2; names.has(name); number += 1) name = `${QUOTED_STAGE.name} ${number}`;
  // The position of a stage is unique only at the end of the transaction, so the later stages move up in one step.
  await scope.tx.pipelineStage.updateMany({ where: { pipelineId, position: { gte: position } }, data: { position: { increment: 1 }, updatedAt: scope.now, version: { increment: 1 } } });
  const id = newId();
  await scope.tx.pipelineStage.create({ data: { id, tenantId: scope.tenantId, pipelineId, name, position, leadStatus: QUOTED_STAGE.leadStatus, createdAt: scope.now, updatedAt: scope.now } });
  return { id };
}

/**
 * Sends an event to a lead. Every change of a lead status goes through here, orders too:
 * - qualifying links the customer with the phone or email of the lead, or creates one;
 * - a lead that leaves Lost loses its reason;
 * - after a change the lead moves to the first stage with its new status, unless its stage has it already. A
 *   disqualified lead keeps its stage but leaves the board.
 * A refusal rolls the whole command back when `mustSucceed` is set.
 */
export async function sendLeadEvent(scope: CommandScope, leadId: string, event: string, data: TransitionData = {}): Promise<UserError[] | null> {
  const result = await transition(scope, { workflow: LEAD, id: leadId }, event, data);
  if (!result.ok) return result.errors;
  if (result.repeated) return null;
  const lead = await scope.tx.lead.findUniqueOrThrow({ where: { id: leadId }, include: { stage: true } });
  // Only a lost lead has a reason; the database checks it.
  if (result.from === "lost" && lead.lostReason !== null) await scope.tx.lead.update({ where: { id: leadId }, data: { lostReason: null } });
  if (event === "qualified" && !lead.customerId) {
    const customerId = await customerForLead(scope, lead);
    await scope.tx.lead.update({ where: { id: leadId }, data: { customerId } });
  }
  if (result.to !== "disqualified" && lead.stage.leadStatus !== result.to) {
    const stage =
      result.to === QUOTED_STAGE.leadStatus
        ? await ensureQuotedStage(scope, lead.stage.pipelineId)
        : await scope.tx.pipelineStage.findFirst({ where: { pipelineId: lead.stage.pipelineId, leadStatus: result.to }, orderBy: { position: "asc" } });
    if (stage) await scope.tx.lead.update({ where: { id: leadId }, data: { stageId: stage.id } });
  }
  return null;
}

/** The same as sendLeadEvent, for a step of another command: a refusal rolls the whole command back. */
export async function mustSendLeadEvent(scope: CommandScope, leadId: string, event: string, data: TransitionData = {}): Promise<void> {
  const errors = await sendLeadEvent(scope, leadId, event, data);
  if (errors) throw new RefusedError(errors);
}

const leadInput = z.object({
  sourceId: id,
  customerId: id.nullish(),
  contactName: z.string().nullish(),
  contactPhone: z.string().nullish(),
  contactEmail: z.string().nullish(),
  need: z.string().nullish(),
  estimatedValue: money.nullish(),
  ownerId: id.nullish(),
  custom: z.record(z.string(), z.unknown()).nullish(),
  conversationId: id.nullish(),
});

/** The lead of a change in the person's range, locked, with its version checked. */
async function leadFor(scope: CommandScope, leadId: string, seen: number | null | undefined) {
  await scope.tx.$executeRaw`select 1 from lead where id = ${leadId}::uuid for update`;
  const lead = await scope.tx.lead.findFirst({ where: { AND: [{ id: leadId }, leadsInRange(scopeFilter(scope, "lead.manage"))] } });
  if (!lead) return refused(notFound("lead"));
  if (seen != null && seen !== lead.version) return versionOld(lead, "lead");
  return lead;
}

const isRefusal = (value: unknown): value is CommandResult<never> => typeof value === "object" && value !== null && "ok" in value && (value as { ok: boolean }).ok === false;

/**
 * Creates or changes a lead. It needs a name, a phone or an email; phones are stored as E.164, emails in lower case.
 * A new lead starts in the first stage of the default pipeline. Its status changes only through events.
 * A new lead may come from a conversation the person may read; a conversation has at most one lead, so a second gives
 * CONFLICT `conversation_has_lead` with the first (#164). A change keeps the link.
 */
export const saveLead = defineCommand({
  name: "lead.save",
  permission: "lead.manage",
  input: z.object({ id: id.nullish(), input: leadInput, version }),
  async run(scope, { id: leadId, input, version: seen }) {
    const { tx, now } = scope;
    const { country, currency } = await companyOf(scope);
    const filter = scopeFilter(scope, "lead.manage");
    // A change locks its lead in the person's range first (#124): the link it reads below cannot change meanwhile, and a
    // lead outside the range answers NOT_FOUND before anything tells about its customer.
    const existing = leadId ? await leadFor(scope, leadId, seen) : null;
    if (isRefusal(existing)) return existing;
    const name = input.contactName?.trim() || null;
    const need = input.need?.trim() || null;
    const phone = input.contactPhone?.trim() ? normalPhone(input.contactPhone, country) : null;
    const email = input.contactEmail?.trim() ? normalContactEmail(input.contactEmail) : null;
    const errors: UserError[] = [];
    if (!name && !input.contactPhone?.trim() && !input.contactEmail?.trim()) errors.push(invalid(["input", "contactName"], "Enter a name, a phone or an email.", "required"));
    if (name && name.length > CRM_NAME_MAX) errors.push(invalid(["input", "contactName"], "The name is too long.", "too_long"));
    if (input.contactPhone?.trim() && !phone) errors.push(invalid(["input", "contactPhone"], "This is not a phone number."));
    if (input.contactEmail?.trim() && !email) errors.push(invalid(["input", "contactEmail"], "This is not an email address."));
    if (need && need.length > CRM_TEXT_MAX) errors.push(invalid(["input", "need"], "The need is too long.", "too_long"));
    if (input.estimatedValue && input.estimatedValue.amount < BigInt(0)) errors.push(invalid(["input", "estimatedValue"], "The value cannot be negative."));
    if (input.estimatedValue && input.estimatedValue.currency !== currency) errors.push(invalid(["input", "estimatedValue"], "The value must be in the currency of the company.", "wrong_currency"));
    if ((await tx.leadSource.count({ where: { id: input.sourceId } })) === 0) errors.push(invalid(["input", "sourceId"], "The source does not exist."));
    // A new link needs a customer that the person may read and could choose: not archived, not merged into another.
    // The customer a lead has already stays, also when it was archived since.
    const linked = existing?.customerId ?? null;
    const choosable = scope.can("customer.read") ? customersInRange(scopeFilter(scope, "customer.read")) : null;
    if (input.customerId && input.customerId !== linked) {
      const merged = await mergedCustomerError(scope, input.customerId, ["input", "customerId"]);
      if (merged) errors.push(merged);
      else if (!choosable || (await tx.customer.count({ where: { AND: [{ id: input.customerId, archivedAt: null, mergedIntoId: null }, choosable] } })) === 0) {
        errors.push(invalid(["input", "customerId"], "The customer does not exist."));
      }
    }
    // The conversation of a new lead: one of customers, read by conversation.read, which has no narrower range.
    const conversationId = !leadId && input.conversationId ? input.conversationId : null;
    if (conversationId && (!scope.can("conversation.read") || (await tx.conversation.count({ where: { id: conversationId, audience: "customer" } })) === 0)) {
      errors.push(invalid(["input", "conversationId"], "The conversation does not exist."));
    }
    if (errors.length > 0) return refused(...errors);
    if (conversationId) {
      // Locked, so two leads made from one conversation at the same time find each other.
      await tx.$executeRaw`select 1 from conversation where id = ${conversationId}::uuid for update`;
      const existing = await tx.lead.findFirst({ where: { conversationId }, select: { id: true } });
      if (existing) {
        // The payload reads the lead within the person's range, so a lead of others stays hidden.
        return refusedWith(existing, { code: "CONFLICT", reason: "conversation_has_lead", message: "This conversation has a lead already.", field: ["input", "conversationId"] });
      }
    }

    const data = {
      sourceId: input.sourceId,
      contactName: name,
      contactPhone: phone,
      contactEmail: email,
      need,
      estimatedValue: input.estimatedValue?.amount ?? null,
      ...(input.customerId !== undefined ? { customerId: input.customerId ?? null } : {}),
      ...(input.custom ? { custom: input.custom as object } : {}),
    };
    if (leadId && existing) {
      const owner = input.ownerId === undefined || filter.scope === "OWN" ? existing.ownerMembershipId : await ownerFor(scope, filter, input.ownerId);
      if (isError(owner)) return refused(owner);
      await tx.lead.update({ where: { id: leadId }, data: { ...data, ownerMembershipId: owner, updatedAt: now, version: { increment: 1 } } });
      return ok({ id: leadId });
    }
    const owner = await ownerFor(scope, filter, input.ownerId);
    if (isError(owner)) return refused(owner);
    return ok({ id: await createLead(scope, { ...data, conversationId, ownerMembershipId: owner }) });
  },
});

/** Events that a move sends. Lost and "not a request" need a reason, and Won comes from an order: they have their own operations. */
const MOVE_EVENTS = new Set(["contact_made", "qualified", "reopened"]);

/**
 * Moves a lead to a stage: a stage of the same status changes only the stage; another status sends the one event that
 * leads there. If no single event leads there, the move is refused.
 */
export const moveLead = defineCommand({
  name: "lead.move",
  permission: "lead.manage",
  input: z.object({ id, stageId: id, version }),
  async run(scope, { id: leadId, stageId, version: seen }) {
    const lead = await leadFor(scope, leadId, seen);
    if (isRefusal(lead)) return lead;
    const stage = await scope.tx.pipelineStage.findUnique({ where: { id: stageId } });
    // Only a stage of the lead's own pipeline (#124): a company gets more pipelines with v1.0.
    const current = await scope.tx.pipelineStage.findUniqueOrThrow({ where: { id: lead.stageId }, select: { pipelineId: true } });
    if (!stage || stage.pipelineId !== current.pipelineId) return refusedWith(lead, invalid(["stageId"], "The stage does not exist."));
    if (stage.leadStatus === lead.status) {
      await scope.tx.lead.update({ where: { id: leadId }, data: { stageId, updatedAt: scope.now, version: { increment: 1 } } });
      return ok({ id: leadId });
    }
    const events = [...new Set(LEAD.rows.filter((row) => row.from === lead.status && row.to === stage.leadStatus && MOVE_EVENTS.has(row.event)).map((row) => row.event))];
    if (events.length !== 1) {
      return refusedWith(lead, { code: "INVALID_TRANSITION", message: `No single event leads from ${lead.status} to ${stage.leadStatus}.` });
    }
    const errors = await sendLeadEvent(scope, leadId, events[0], { version: seen });
    if (errors) return refusedWith(lead, ...errors);
    await scope.tx.lead.update({ where: { id: leadId }, data: { stageId } });
    return ok({ id: leadId });
  },
});

/** A command that sends one lead event, with a reason when the event needs one. */
function leadEventCommand(name: string, event: string, extra: z.ZodRawShape = {}, prepare?: (scope: CommandScope, lead: { id: string }, input: Record<string, unknown>) => Promise<UserError | null>) {
  return defineCommand({
    name,
    permission: "lead.manage",
    input: z.object({ id, version, ...extra }),
    async run(scope, input: Record<string, unknown> & { id: string; version?: number | null }) {
      const lead = await leadFor(scope, input.id, input.version);
      if (isRefusal(lead)) return lead;
      const problem = prepare ? await prepare(scope, lead, input) : null;
      if (problem) return refusedWith(lead, problem);
      const reason = typeof input.reason === "string" ? input.reason.trim() : null;
      const errors = await sendLeadEvent(scope, input.id, event, { version: input.version, reason });
      return errors ? refusedWith(lead, ...errors) : ok({ id: input.id });
    },
  });
}

export const contactLead = leadEventCommand("lead.contact", "contact_made");
export const qualifyLead = leadEventCommand("lead.qualify", "qualified");

/** Lost needs a reason, which the lead keeps. */
export const loseLead = leadEventCommand("lead.lose", "lead_lost", { reason: z.string() }, async (scope, lead, input) => {
  const reason = String(input.reason).trim();
  if (!reason) return invalid(["reason"], "Enter the reason.", "required");
  if (reason.length > CRM_TEXT_MAX) return invalid(["reason"], "The reason is too long.", "too_long");
  await scope.tx.lead.update({ where: { id: lead.id }, data: { lostReason: reason } });
  return null;
});

/**
 * True if following "duplicate of" from a lead comes to the target: linking the target to it would make a circle of
 * any length (#124). Each lead has at most one "duplicate of", so the walk ends at a lead without one or at a lead seen.
 */
async function duplicateChainReaches(scope: CommandScope, fromId: string, targetId: string): Promise<boolean> {
  const seen = new Set<string>();
  let current: string | null = fromId;
  while (current && !seen.has(current)) {
    if (current === targetId) return true;
    seen.add(current);
    const next: { duplicateOfId: string | null } | null = await scope.tx.lead.findUnique({ where: { id: current }, select: { duplicateOfId: true } });
    current = next?.duplicateOfId ?? null;
  }
  return false;
}

/** "Not a request": spam, a duplicate of another lead, which is linked, or a request the company does not serve. */
export const disqualifyLead = leadEventCommand("lead.disqualify", "disqualified", { reason: z.string(), duplicateOfId: id.nullish() }, async (scope, lead, input) => {
  const reason = String(input.reason);
  if (!(DISQUALIFY_REASONS as readonly string[]).includes(reason)) return invalid(["reason"], "Choose spam, duplicate or not served.");
  const duplicateOfId = (input.duplicateOfId as string | null | undefined) ?? null;
  if (reason !== "duplicate") return null;
  if (!duplicateOfId || duplicateOfId === lead.id) return invalid(["duplicateOfId"], "Choose the other lead.", "required");
  // Another lead that the person reaches: in their range of lead.read, or of lead.manage for a role without lead.read.
  const range = leadsInRange(scopeFilter(scope, scope.can("lead.read") ? "lead.read" : "lead.manage"));
  const other = await scope.tx.lead.findFirst({ where: { AND: [{ id: duplicateOfId }, range] }, select: { id: true } });
  if (!other || (await duplicateChainReaches(scope, duplicateOfId, lead.id))) return invalid(["duplicateOfId"], "The other lead does not exist.");
  await scope.tx.lead.update({ where: { id: lead.id }, data: { duplicateOfId } });
  return null;
});

/** A lost lead opened again is contacted, and its reason is cleared. */
export const reopenLead = leadEventCommand("lead.reopen", "reopened");

// ---------------------------------------------------------------------------------------------------------------------
// Notes

/** Adds a note to a lead, customer or order that the person may change. Notes cannot be changed or deleted. */
export const addNote = defineCommand({
  name: "note.add",
  permission: "note.manage",
  input: z.object({ subject: z.object({ type: z.string(), id }), body: z.string() }),
  async run(scope, { subject, body }) {
    const text = body.trim();
    if (!text) return refused(invalid(["body"], "Write the note.", "required"));
    if (text.length > CRM_TEXT_MAX) return refused(invalid(["body"], "The note is too long.", "too_long"));
    const author = memberOf(scope);
    if (!author) return refused({ code: "FORBIDDEN", message: "Only a member can write a note." });
    const label = isNoteSubject(subject.type) ? await subjectLabel(scope.tx, scope, subject.type, subject.id, NOTE_SUBJECTS[subject.type].manage) : null;
    if (label === null) return refused({ code: "NOT_FOUND", message: "No record has this id.", field: ["subject", "id"] });
    const noteId = newId();
    await scope.tx.note.create({
      data: { id: noteId, tenantId: scope.tenantId, subjectType: subject.type.toLowerCase(), subjectId: subject.id, authorMembershipId: author, body: text, createdAt: scope.now, updatedAt: scope.now },
    });
    return ok({ id: noteId });
  },
});
