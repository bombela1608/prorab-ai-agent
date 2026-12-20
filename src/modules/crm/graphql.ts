import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { withTenant } from "@/platform/tenancy";
import { addNote, archiveCustomer, contactLead, disqualifyLead, loseLead, moveLead, qualifyLead, reopenLead, saveCustomer, saveLead } from "./commands";
import { isNoteSubject, NOTE_SUBJECTS, notesOf, readCustomer, readCustomers, readLead, readLeads, readLeadSources, readNotes, readPipelines, readTimeline, subjectLabel } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

/**
 * Runs a command and answers with the record as it is now, or the errors with the current record of a refusal. A person
 * who may change but not read the record gets none: the change is saved, and an error would look like a failure (#124).
 */
async function change<Value>(command: AnyCommand, context: GraphQLContext, args: Args, readPermission: string, read: (id: string) => Promise<Value | null>) {
  const session = allowed(context, command.permission);
  const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
  const shown = (id: string | undefined) => (id && session.can(readPermission) ? read(id) : null);
  if (result.ok) return { record: await shown(result.value.id), errors: [] as unknown[] };
  return { record: await shown((result.current as { id?: string } | undefined)?.id), errors: result.errors as unknown[] };
}

function leadMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const { record, errors } = await change(command, context, args, "lead.read", (id) => readLead(allowed(context, "lead.read"), id));
    return { lead: record, errors };
  };
}

function customerMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const { record, errors } = await change(command, context, args, "customer.read", (id) => readCustomer(allowed(context, "customer.read"), id));
    return { customer: record, errors };
  };
}

/** Resolvers of the customer, lead and note operations in docs/api/graphql/staff/01-mvp.graphql. */
export const crmResolvers = {
  customers: (_parent: unknown, args: Args, context: GraphQLContext) => readCustomers(allowed(context, "customer.read"), args),
  customer: (_parent: unknown, args: Args, context: GraphQLContext) => readCustomer(allowed(context, "customer.read"), String(args.id)),
  customerTimeline: (_parent: unknown, args: Args, context: GraphQLContext) =>
    readTimeline(allowed(context, "customer.read"), args as { customerId: string; first?: number | null; after?: string | null }),
  leads: (_parent: unknown, args: Args, context: GraphQLContext) => readLeads(allowed(context, "lead.read"), args),
  lead: (_parent: unknown, args: Args, context: GraphQLContext) => readLead(allowed(context, "lead.read"), String(args.id)),
  leadSources: (_parent: unknown, _args: Args, context: GraphQLContext) => readLeadSources(allowed(context, "lead.read")),
  pipelines: (_parent: unknown, _args: Args, context: GraphQLContext) => readPipelines(allowed(context, "lead.read")),
  notes: (_parent: unknown, args: Args, context: GraphQLContext) =>
    readNotes(allowed(context, "note.read"), args as { subject: { type: string; id: string }; first?: number | null; after?: string | null }),

  customerSave: customerMutation(saveCustomer as AnyCommand),
  customerArchive: customerMutation(archiveCustomer as AnyCommand),
  leadSave: leadMutation(saveLead as AnyCommand),
  leadMove: leadMutation(moveLead as AnyCommand),
  leadContact: leadMutation(contactLead as AnyCommand),
  leadQualify: leadMutation(qualifyLead as AnyCommand),
  leadLose: leadMutation(loseLead as AnyCommand),
  leadDisqualify: leadMutation(disqualifyLead as AnyCommand),
  leadReopen: leadMutation(reopenLead as AnyCommand),

  async noteAdd(_parent: unknown, args: Args, context: GraphQLContext) {
    const session = allowed(context, addNote.permission);
    const { record, errors } = await change(addNote as AnyCommand, context, args, addNote.permission, (id: string) =>
      withTenant(session.tenantId, async (tx) => {
        const row = await tx.note.findUnique({ where: { id } });
        if (!row) return null;
        const type = row.subjectType.toUpperCase();
        const label = isNoteSubject(type) ? await subjectLabel(tx, session, type, row.subjectId, NOTE_SUBJECTS[type].manage) : null;
        return (await notesOf(tx, [row], new Map([[row.subjectId, label ?? ""]])))[0];
      }),
    );
    return { note: record, errors };
  },
};
