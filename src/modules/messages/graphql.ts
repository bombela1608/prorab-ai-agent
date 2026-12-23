import { readCustomer } from "@/modules/crm/queries";
import { readInvoice } from "@/modules/finance/queries";
import type { RequestContext } from "@/platform/context";
import { executeCommand, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { readConsents, setConsent } from "./consent";
import { remindInvoice } from "./plan";
import { readCustomerMessages } from "./queries";

type Args = Record<string, unknown>;

/** The consents of a customer, each with the customer as the schema shows it. One read of the customer for all. */
async function consentsWithCustomer(context: RequestContext, customerId: string) {
  const rows = await readConsents(context, customerId);
  if (rows.length === 0) return rows;
  const customer = await readCustomer(context, customerId);
  return rows.map((row) => ({ ...row, customer }));
}

/** Resolvers of consents, customerMessages and invoiceRemind in docs/api/graphql/staff/02-pilot.graphql (PILOT-B8). */
export const messageResolvers = {
  consents: (_parent: unknown, args: Args, context: GraphQLContext) => consentsWithCustomer(allowed(context, "customer.read"), String(args.customerId)),

  customerMessages: (_parent: unknown, args: Args, context: GraphQLContext) => readCustomerMessages(allowed(context, "customer.read"), args.subject as { type: string; id: string }),

  consentSet: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "customer.manage");
    const result = (await executeCommand(setConsent, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    if (!result.ok) return { consent: null, errors: result.errors };
    const rows = await consentsWithCustomer(allowed(context, "customer.read"), String(args.customerId));
    return { consent: rows.find((row) => row.id === result.value.id) ?? null, errors: [] };
  },

  invoiceRemind: async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, "invoice.manage");
    const result = (await executeCommand(remindInvoice, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const id = result.ok ? result.value.id : (result.current as { id?: string } | undefined)?.id;
    const invoice = id ? await readInvoice(allowed(context, "invoice.read"), id).catch(() => null) : null;
    return { invoice, errors: result.ok ? [] : result.errors };
  },
};

