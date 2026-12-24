import { z } from "zod";
import { defineCommand, ok, refused, refusedWith, type CommandScope } from "@/platform/commands";
import type { UserError } from "@/platform/errors";
import { audit } from "@/platform/audit";
import { newId } from "@/platform/ids";
import { scopeFilter } from "@/platform/permissions";
import { LINKED_TABLES, MOVED_TABLES, SUBJECT_TABLES } from "./tables";

// customerMerge of PILOT-B9: the records of the source move to the target, the source is archived and points to it.
// Merging cannot be undone, and needs customer.manage with the range "all".

const id = z.uuid();
/** The action of the audit entry of a merge. */
export const MERGED_ACTION = "customer.merged";

const notFound = (field: string): UserError => ({ code: "NOT_FOUND", message: "No customer has this id.", field: [field] });

/**
 * Merges the source customer into the target in one transaction.
 * - Leads, quotes, orders, invoices, payments, conversations, addresses, price lists, tasks and files move.
 * - Notes cannot be changed, so they are copied to the target with their author and time; the originals stay.
 * - A contact the target has already stays once: an address that came back stays marked, and the target's primary wins.
 * - Reminder choices of the same topic keep only the channels both allowed: a refusal wins over an allowance.
 * - The signed links of the moved quotes, invoices and the visits of the moved orders end (`link_version` rises).
 * - Both customers are locked first, in the order of their ids; one audit entry keeps what moved and what was dropped.
 * - The target keeps its values; a differing name of the source is kept as a note on the target.
 * Cost: the lock, one statement per table of ./tables and for the visits, the reads of both customers, their contacts,
 * choices and notes, and the audit entry.
 */
export const mergeCustomers = defineCommand({
  name: "customer.merge",
  permission: "customer.manage",
  input: z.object({ sourceId: id, targetId: id }),
  async run(scope, { sourceId, targetId }) {
    if (scopeFilter(scope, "customer.manage").scope !== "ALL") return refused({ code: "FORBIDDEN", message: "Merging needs customer.manage for all customers." });
    if (sourceId === targetId) return refused({ code: "VALIDATION", reason: "same_customer", message: "Choose two different customers.", field: ["targetId"] });
    // Both customers are locked in the order of their ids, so two merges of the same customers wait for each other
    // instead of each seeing the other one still active (#555 review); the checks below read after the lock.
    await scope.tx.$queryRawUnsafe(`SELECT id FROM customer WHERE id IN ($1::uuid, $2::uuid) ORDER BY id FOR UPDATE`, sourceId, targetId);
    const [source, target] = await Promise.all([scope.tx.customer.findFirst({ where: { id: sourceId } }), scope.tx.customer.findFirst({ where: { id: targetId } })]);
    if (!source) return refused(notFound("sourceId"));
    if (!target) return refused(notFound("targetId"));
    if (source.mergedIntoId || target.mergedIntoId) return refusedWith(target, { code: "GUARD_FAILED", reason: "customer_merged", message: "One of the customers was merged already." });
    if (source.anonymisedAt || target.anonymisedAt) return refusedWith(target, { code: "GUARD_FAILED", reason: "customer_anonymised", message: "An anonymised customer cannot be merged." });
    if (target.archivedAt) return refusedWith(target, { code: "GUARD_FAILED", reason: "target_archived", message: "Restore the customer to merge into it." });

    const contacts = await mergeContacts(scope, sourceId, targetId);
    const choices = await mergeChoices(scope, sourceId, targetId);
    const moved: Record<string, number> = {};
    // The visits of the source's orders follow their order: their signed links end too.
    moved.appointment_links = await scope.tx.$executeRawUnsafe(
      `UPDATE appointment SET link_version = link_version + 1 WHERE order_id IN (SELECT id FROM sales_order WHERE customer_id = $1::uuid)`,
      sourceId,
    );
    for (const table of LINKED_TABLES) {
      await scope.tx.$executeRawUnsafe(`UPDATE "${table}" SET link_version = link_version + 1 WHERE customer_id = $1::uuid`, sourceId);
    }
    // The portal logins of the source move to the target, and their sessions end at once (PILOT-B7, decided).
    await scope.tx.customerAccount.updateMany({ where: { customerId: sourceId }, data: { sessionsEndedAt: scope.now, updatedAt: scope.now } });
    for (const table of MOVED_TABLES) {
      moved[table] = await scope.tx.$executeRawUnsafe(`UPDATE "${table}" SET customer_id = $2::uuid WHERE customer_id = $1::uuid`, sourceId, targetId);
    }
    // A file on both stays once, on the target.
    moved.attachment_duplicates = await scope.tx.$executeRawUnsafe(
      `DELETE FROM attachment a WHERE a.subject_type = 'customer' AND a.subject_id = $1::uuid AND EXISTS (SELECT 1 FROM attachment b WHERE b.subject_type = 'customer' AND b.subject_id = $2::uuid AND b.file_id = a.file_id)`,
      sourceId,
      targetId,
    );
    for (const table of SUBJECT_TABLES) {
      moved[table] = await scope.tx.$executeRawUnsafe(`UPDATE "${table}" SET subject_id = $2::uuid WHERE subject_type = 'customer' AND subject_id = $1::uuid`, sourceId, targetId);
    }
    moved.note = await copyNotes(scope, sourceId, targetId);
    moved.customer_contact = contacts.moved;
    moved.notification_preference = choices.moved;
    const author = scope.actor.type === "member" ? scope.actor.id : null;
    if (author && source.displayName.trim() !== target.displayName.trim()) {
      await scope.tx.note.create({
        data: { id: newId(), tenantId: scope.tenantId, subjectType: "customer", subjectId: targetId, authorMembershipId: author, body: `Merged from ${source.displayName}.`, createdAt: scope.now, updatedAt: scope.now },
      });
    }
    await scope.tx.customer.update({ where: { id: sourceId }, data: { mergedIntoId: targetId, archivedAt: source.archivedAt ?? scope.now, updatedAt: scope.now, version: { increment: 1 } } });
    await scope.tx.customer.update({ where: { id: targetId }, data: { updatedAt: scope.now, version: { increment: 1 } } });
    // Merging cannot be undone: the entry keeps who merged what, the rows that were dropped and the counts that moved.
    await audit(scope, {
      action: MERGED_ACTION,
      entityType: "customer",
      entityId: targetId,
      before: { sourceId, sourceName: source.displayName, droppedContacts: contacts.dropped, changedChoices: choices.changed },
      after: { sourceId, targetId, moved },
    });
    return ok({ id: targetId });
  },
});

/** Contacts of the source move; one the target has already stays once, with the mark of an address that came back. */
async function mergeContacts(scope: CommandScope, sourceId: string, targetId: string) {
  const [moving, kept] = await Promise.all([scope.tx.customerContact.findMany({ where: { customerId: sourceId } }), scope.tx.customerContact.findMany({ where: { customerId: targetId } })]);
  const dropped: { kind: string; value: string; isPrimary: boolean; bouncedAt: string | null }[] = [];
  for (const contact of moving) {
    const same = kept.find((other) => other.kind === contact.kind && other.valueNormalized === contact.valueNormalized);
    if (same) {
      if (contact.bouncedAt && (!same.bouncedAt || same.bouncedAt < contact.bouncedAt)) await scope.tx.customerContact.update({ where: { id: same.id }, data: { bouncedAt: contact.bouncedAt, updatedAt: scope.now } });
      await scope.tx.customerContact.delete({ where: { id: contact.id } });
      dropped.push({ kind: contact.kind, value: contact.value, isPrimary: contact.isPrimary, bouncedAt: contact.bouncedAt?.toISOString() ?? null });
      continue;
    }
    // The target's primary contact of a kind stays primary.
    const primary = contact.isPrimary && kept.some((other) => other.kind === contact.kind && other.isPrimary);
    await scope.tx.customerContact.update({ where: { id: contact.id }, data: { customerId: targetId, ...(primary ? { isPrimary: false } : {}), updatedAt: scope.now } });
  }
  return { moved: moving.length - dropped.length, dropped };
}

/** Reminder choices of the source move; for a topic both chose, only the channels both allowed stay. */
async function mergeChoices(scope: CommandScope, sourceId: string, targetId: string) {
  const [moving, kept] = await Promise.all([scope.tx.notificationPreference.findMany({ where: { customerId: sourceId } }), scope.tx.notificationPreference.findMany({ where: { customerId: targetId } })]);
  const changed: { topic: string; source: string[]; target: string[] }[] = [];
  for (const choice of moving) {
    const same = kept.find((other) => other.topic === choice.topic);
    if (same) {
      await scope.tx.notificationPreference.update({ where: { id: same.id }, data: { channels: same.channels.filter((channel) => choice.channels.includes(channel)), updatedAt: scope.now, version: { increment: 1 } } });
      await scope.tx.notificationPreference.delete({ where: { id: choice.id } });
      changed.push({ topic: choice.topic, source: choice.channels, target: same.channels });
    } else {
      await scope.tx.notificationPreference.update({ where: { id: choice.id }, data: { customerId: targetId, updatedAt: scope.now } });
    }
  }
  return { moved: moving.length - changed.length, changed };
}

/** Notes of the source are copied to the target with their author and time, oldest first; notes cannot be changed. */
async function copyNotes(scope: CommandScope, sourceId: string, targetId: string): Promise<number> {
  const notes = await scope.tx.note.findMany({ where: { subjectType: "customer", subjectId: sourceId }, orderBy: { createdAt: "asc" } });
  if (notes.length === 0) return 0;
  await scope.tx.note.createMany({
    data: notes.map((note) => ({ id: newId(), tenantId: scope.tenantId, subjectType: "customer", subjectId: targetId, authorMembershipId: note.authorMembershipId, body: note.body, createdAt: note.createdAt, updatedAt: note.createdAt })),
  });
  return notes.length;
}
