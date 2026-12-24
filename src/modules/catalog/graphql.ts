import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import { batched, type GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { withTenant } from "@/platform/tenancy";
import { archiveCatalogItem, saveCatalogItem, savePriceList, saveTaxRate } from "./commands";
import { readCatalogItem, readCatalogItems, requirementsOfItems, readPriceList, readPriceLists, readPricing, readTaxRates, taxRateOf, type LineInput } from "./queries";

type Args = Record<string, unknown>;

/** Runs a command and answers with the record as it is now, or the errors with the current record of a refusal. */
async function change<Value>(
  command: Command<unknown, { id: string }>,
  context: GraphQLContext,
  args: Args,
  read: (id: string) => Promise<Value | null>,
): Promise<{ record: Value | null; errors: unknown[] }> {
  const session = allowed(context, command.permission);
  const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
  if (result.ok) return { record: await read(result.value.id), errors: [] };
  const id = (result.current as { id?: string } | undefined)?.id;
  return { record: id ? await read(id) : null, errors: result.errors };
}

/** Resolvers of the catalog operations in docs/api/graphql/staff/01-mvp.graphql. */
export const catalogResolvers = {
  catalogItems: (_parent: unknown, args: Args, context: GraphQLContext) => readCatalogItems(allowed(context, "catalog.read"), args),
  catalogItem: (_parent: unknown, args: Args, context: GraphQLContext) => readCatalogItem(allowed(context, "catalog.read"), String(args.id)),
  priceLists: (_parent: unknown, args: Args, context: GraphQLContext) => readPriceLists(allowed(context, "catalog.read"), args),
  taxRates: (_parent: unknown, _args: Args, context: GraphQLContext) => readTaxRates(allowed(context, "catalog.read")),
  pricing: (_parent: unknown, args: Args, context: GraphQLContext) =>
    readPricing(allowed(context, "catalog.read"), args.input as { locationId?: string | null; at?: Date | null; lines: LineInput[] }),

  /** CatalogItem.requirements, read together for all items of one answer. */
  async requirements(parent: { id: string }, _args: Args, context: GraphQLContext) {
    const session = allowed(context, "self.read");
    return (await batched(context, "CatalogItem.requirements", parent.id, (ids) => requirementsOfItems(session.tenantId, ids))) ?? [];
  },
  async catalogItemSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const { record, errors } = await change(saveCatalogItem as Command<unknown, { id: string }>, context, args, (id) => readCatalogItem(allowed(context, "catalog.read"), id));
    return { catalogItem: record, errors };
  },
  async catalogItemArchive(_parent: unknown, args: Args, context: GraphQLContext) {
    const { record, errors } = await change(archiveCatalogItem as Command<unknown, { id: string }>, context, args, (id) => readCatalogItem(allowed(context, "catalog.read"), id));
    return { catalogItem: record, errors };
  },
  async priceListSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const { record, errors } = await change(savePriceList as Command<unknown, { id: string }>, context, args, (id) => readPriceList(allowed(context, "catalog.read"), id));
    return { priceList: record, errors };
  },
  async taxRateSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const session = allowed(context, "catalog.read");
    const { record, errors } = await change(saveTaxRate as Command<unknown, { id: string }>, context, args, async (id) => {
      const row = await withTenant(session.tenantId, (tx) => tx.taxRate.findUnique({ where: { id } }));
      return row && taxRateOf(row);
    });
    return { taxRate: record, errors };
  },
};
