import { z } from "zod";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { LINKED_TABLES, MOVED_TABLES, SUBJECT_TABLES } from "./tables";

// customerMerge of PILOT-B9: the records of the source move to the target, the source is archived and points to it.
// Merging cannot be undone, and needs customer.manage with the range "all".

const id = z.uuid();
const notFound = (field: string): UserError => ({ code: "NOT_FOUND", message: "No customer has this id.", field: [field] });

/**
 * Merges the source customer into the target in one transaction.
 * - Leads, quotes, orders, invoices, payments, conversations, addresses, price lists, tasks and files move.
 * - Notes cannot be changed, so they are copied to the target with their author and time; the originals stay.
 * - A contact the target has already stays once: an address that came back stays marked, and the target's primary wins.
 * - Reminder choices of the same topic keep only the channels both allowed: a refusal wins over an allowance.
 * - The signed links of the moved quotes and invoices end (`link_version` rises).
 * - The target keeps its values; a differing name of the source is kept as a note on the target.
 * Cost: one statement per table of ./tables, plus the reads of both customers, their contacts, choices and notes.
 */
export const mergeCustomers = defineCommand({
  name: "customer.merge",
  permission: "customer.manage",
  input: z.object({ sourceId: id, targetId: id }),
  async run(scope, { sourceId, targetId }) {
    if (scopeFilter(scope, "customer.manage").scope === "OWN") return refused({ code: "FORBIDDEN", message: "Merging needs customer.manage for all customers." });
    if (sourceId === targetId) return refused({ code: "VALIDATION", reason: "same_customer", message: "Choose two different customers.", field: ["targetId"] });
    const [source, target] = await Promise.all([scope.tx.customer.findFirst({ where: { id: sourceId } }), scope.tx.customer.findFirst({ where: { id: targetId } })]);
    if (!source) return refused(notFound("sourceId"));
    if (!target) return refused(notFound("targetId"));
    if (source.mergedIntoId || target.mergedIntoId) return refusedWith(target, { code: "GUARD_FAILED", reason: "customer_merged", message: "One of the customers was merged already." });
    if (source.anonymisedAt || target.anonymisedAt) return refusedWith(target, { code: "GUARD_FAILED", reason: "customer_anonymised", message: "An anonymised customer cannot be merged." });
    if (target.archivedAt) return refusedWith(target, { code: "GUARD_FAILED", reason: "target_archived", message: "Restore the customer to merge into it." });

    await mergeContacts(scope, sourceId, targetId);
    await mergeChoices(scope, sourceId, targetId);
    for (const table of LINKED_TABLES) {
      await scope.tx.$executeRawUnsafe(`UPDATE "${table}" SET link_version = link_version + 1 WHERE customer_id = $1::uuid`, sourceId);
    }
    for (const table of MOVED_TABLES) {
      await scope.tx.$executeRawUnsafe(`UPDATE "${table}" SET customer_id = $2::uuid WHERE customer_id = $1::uuid`, sourceId, targetId);
    }
    // A file on both stays once, on the target.
    await scope.tx.$executeRawUnsafe(
      `DELETE FROM attachment a WHERE a.subject_type = 'customer' AND a.subject_id = $1::uuid AND EXISTS (SELECT 1 FROM attachment b WHERE b.subject_type = 'customer' AND b.subject_id = $2::uuid AND b.file_id = a.file_id)`,
      sourceId,
      targetId,
    );
    for (const table of SUBJECT_TABLES) {
      await scope.tx.$executeRawUnsafe(`UPDATE "${table}" SET subject_id = $2::uuid WHERE subject_type = 'customer' AND subject_id = $1::uuid`, sourceId, targetId);
    }
    await copyNotes(scope, sourceId, targetId);
    const author = scope.actor.type === "member" ? scope.actor.id : null;
    if (author && source.displayName.trim() !== target.displayName.trim()) {
      await scope.tx.note.create({
        data: { id: newId(), tenantId: scope.tenantId, subjectType: "customer", subjectId: targetId, authorMembershipId: author, body: `Merged from ${source.displayName}.`, createdAt: scope.now, updatedAt: scope.now },
      });
    }
    await scope.tx.customer.update({ where: { id: sourceId }, data: { mergedIntoId: targetId, archivedAt: source.archivedAt ?? scope.now, updatedAt: scope.now, version: { increment: 1 } } });
    await scope.tx.customer.update({ where: { id: targetId }, data: { updatedAt: scope.now, version: { increment: 1 } } });
    return ok({ id: targetId });
  },
});

/** Contacts of the source move; one the target has already stays once, with the mark of an address that came back. */
async function mergeContacts(scope: CommandScope, sourceId: string, targetId: string) {
  const [moving, kept] = await Promise.all([scope.tx.customerContact.findMany({ where: { customerId: sourceId } }), scope.tx.customerContact.findMany({ where: { customerId: targetId } })]);
  for (const contact of moving) {
    const same = kept.find((other) => other.kind === contact.kind && other.valueNormalized === contact.valueNormalized);
    if (same) {
      if (contact.bouncedAt && (!same.bouncedAt || same.bouncedAt < contact.bouncedAt)) await scope.tx.customerContact.update({ where: { id: same.id }, data: { bouncedAt: contact.bouncedAt, updatedAt: scope.now } });
      await scope.tx.customerContact.delete({ where: { id: contact.id } });
      continue;
    }
    // The target's primary contact of a kind stays primary.
    const primary = contact.isPrimary && kept.some((other) => other.kind === contact.kind && other.isPrimary);
    await scope.tx.customerContact.update({ where: { id: contact.id }, data: { customerId: targetId, ...(primary ? { isPrimary: false } : {}), updatedAt: scope.now } });
  }
}

/** Reminder choices of the source move; for a topic both chose, only the channels both allowed stay. */
async function mergeChoices(scope: CommandScope, sourceId: string, targetId: string) {
  const [moving, kept] = await Promise.all([scope.tx.notificationPreference.findMany({ where: { customerId: sourceId } }), scope.tx.notificationPreference.findMany({ where: { customerId: targetId } })]);
  for (const choice of moving) {
    const same = kept.find((other) => other.topic === choice.topic);
    if (same) {
      await scope.tx.notificationPreference.update({ where: { id: same.id }, data: { channels: same.channels.filter((channel) => choice.channels.includes(channel)), updatedAt: scope.now, version: { increment: 1 } } });
      await scope.tx.notificationPreference.delete({ where: { id: choice.id } });
    } else {
      await scope.tx.notificationPreference.update({ where: { id: choice.id }, data: { customerId: targetId, updatedAt: scope.now } });
    }
  }
}

/** Notes of the source are copied to the target with their author and time, oldest first; notes cannot be changed. */
async function copyNotes(scope: CommandScope, sourceId: string, targetId: string) {
  const notes = await scope.tx.note.findMany({ where: { subjectType: "customer", subjectId: sourceId }, orderBy: { createdAt: "asc" } });
  if (notes.length === 0) return;
  await scope.tx.note.createMany({
    data: notes.map((note) => ({ id: newId(), tenantId: scope.tenantId, subjectType: "customer", subjectId: targetId, authorMembershipId: note.authorMembershipId, body: note.body, createdAt: note.createdAt, updatedAt: note.createdAt })),
  });
}
