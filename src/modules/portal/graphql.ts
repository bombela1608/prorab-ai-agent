import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { saveAddress, saveProfile } from "./commands";
import { readInvoices, readOrder, readOrders, readProfile, readQuotes } from "./queries";

// Resolvers of the portal operations of a signed-in customer that PILOT-B7 part 1 builds. The access rules of the
// endpoint answer UNAUTHENTICATED before they run without a session of the company of the host.

type Args = Record<string, unknown>;

function sessionOf(context: GraphQLContext) {
  // The endpoint lets no operation of `customer` through without a session.
  return context.session!;
}

/** Runs a change, then answers with the profile as it is now, or with the refusal. */
async function profileChange(context: GraphQLContext, command: Command<unknown, unknown>, input: Args) {
  const session = sessionOf(context);
  const result = (await executeCommand(command, session, input, { idempotencyKey: context.idempotencyKey })) as CommandResult<unknown>;
  if (!result.ok) return { profile: null, errors: result.errors };
  return { profile: await readProfile(session), errors: [] };
}

export const portalCustomerResolvers = {
  profile: (_parent: unknown, _args: Args, context: GraphQLContext) => readProfile(sessionOf(context)),
  quotes: (_parent: unknown, args: Args, context: GraphQLContext) => readQuotes(sessionOf(context), args),
  invoices: (_parent: unknown, args: Args, context: GraphQLContext) => readInvoices(sessionOf(context), args),
  orders: (_parent: unknown, args: Args, context: GraphQLContext) => readOrders(sessionOf(context), args),
  order: (_parent: unknown, args: Args, context: GraphQLContext) => readOrder(sessionOf(context), String(args.id)),
  profileSave: (_parent: unknown, args: Args, context: GraphQLContext) =>
    profileChange(context, saveProfile as Command<unknown, unknown>, { displayName: args.displayName, phone: args.phone ?? null, locale: args.locale ?? null }),
  addressSave: (_parent: unknown, args: Args, context: GraphQLContext) => profileChange(context, saveAddress as Command<unknown, unknown>, { input: args.input }),
};
