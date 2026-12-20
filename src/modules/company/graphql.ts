import { executeCommand, type CommandResult } from "@/platform/commands";
import { AppError } from "@/platform/errors";
import { onceForPage, type GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { isUuid } from "@/platform/ids";
import { archiveLocation, saveLocation, setTenantSetting } from "./commands";
import { readLocations, readSettings, readTenant } from "./queries";

type Args = Record<string, unknown>;

// The payload of a mutation: the record under its name, and the errors. A refusal can carry the current record.
function payload(name: string, result: CommandResult<unknown>) {
  return result.ok ? { [name]: result.value, errors: [] } : { [name]: result.current ?? null, errors: result.errors };
}

/** Resolvers of the operations of this module in docs/api/graphql/staff/01-mvp.graphql. */
export const companyResolvers = {
  // The shell of every page and most pages ask for the company; one page load reads it once.
  async tenant(_parent: unknown, _args: Args, context: GraphQLContext) {
    const tenantId = allowed(context, "tenant.read").tenantId;
    const tenant = await onceForPage(context, `tenant:${tenantId}`, () => readTenant(tenantId));
    return { ...tenant, status: tenant.status.toUpperCase() };
  },

  async settings(_parent: unknown, _args: Args, context: GraphQLContext) {
    return readSettings(allowed(context, "tenant.read").tenantId);
  },

  async locations(_parent: unknown, args: Args, context: GraphQLContext) {
    const session = allowed(context, "location.read");
    const after = (args.after as string | null | undefined) ?? null;
    if (after !== null && !isUuid(after)) throw new AppError("VALIDATION", "The cursor is not valid.");
    return readLocations(session.tenantId, { first: args.first as number, after });
  },

  async tenantSettingSet(_parent: unknown, args: Args, context: GraphQLContext) {
    const result = await executeCommand(setTenantSetting, allowed(context, setTenantSetting.permission), args, {
      idempotencyKey: context.idempotencyKey,
    });
    return payload("tenantSetting", result);
  },

  async locationSave(_parent: unknown, args: Args, context: GraphQLContext) {
    const result = await executeCommand(saveLocation, allowed(context, saveLocation.permission), args, {
      idempotencyKey: context.idempotencyKey,
    });
    return payload("location", result);
  },

  async locationArchive(_parent: unknown, args: Args, context: GraphQLContext) {
    const result = await executeCommand(archiveLocation, allowed(context, archiveLocation.permission), args, {
      idempotencyKey: context.idempotencyKey,
    });
    return payload("location", result);
  },
};
