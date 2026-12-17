import { createWorkspace, type WorkspaceInput } from "@/modules/company/workspace";
import { slugProblem } from "@/modules/company/lists";
import { config } from "@/platform/config";
import type { RequestContext } from "@/platform/context";
import { AppError } from "@/platform/errors";
import type { GraphQLContext } from "@/platform/graphql/context";
import { isUuid } from "@/platform/ids";
import { findCompany } from "@/platform/tenancy";
import { clientIp } from "@/platform/auth/request";
import { changeAccountEmail, changeAccountPassword, endAccountSession, endOtherAccountSessions, founderOf, readAccount, saveAccountName, type AccountError } from "./account";
import { SESSION_COOKIE } from "./rules";
import { sessionOfToken } from "./sessions";

// Resolvers of the account schema of MVP-B3: docs/api/graphql/account.graphql.

type Args = Record<string, unknown>;

/** The signed-in login of an account operation. */
function login(context: GraphQLContext): { userId: string; sessionId: string | null } {
  const session = context.session;
  if (!session?.actor.id) throw new AppError("UNAUTHENTICATED", "Sign in first.");
  return { userId: session.actor.id, sessionId: session.sessionId ?? null };
}

/** The payload of an account change: the account, or the errors. */
async function accountPayload(context: GraphQLContext, change: (userId: string, sessionId: string | null) => Promise<AccountError[]>) {
  const { userId, sessionId } = login(context);
  const errors = await change(userId, sessionId);
  return { account: errors.length > 0 ? null : await readAccount(userId, sessionId), errors };
}

export const identityResolvers = {
  async account(_parent: unknown, _args: Args, context: GraphQLContext) {
    const { userId, sessionId } = login(context);
    return readAccount(userId, sessionId);
  },

  async slugAvailable(_parent: unknown, args: Args, context: GraphQLContext) {
    login(context);
    const slug = String(args.slug);
    return slugProblem(slug) === null && (await findCompany(slug)) === null;
  },

  accountSave: (_parent: unknown, args: Args, context: GraphQLContext) => accountPayload(context, (userId) => saveAccountName(userId, String(args.fullName))),

  passwordChange: (_parent: unknown, args: Args, context: GraphQLContext) =>
    accountPayload(context, (userId, sessionId) => changeAccountPassword(userId, sessionId, (args.current as string | null) ?? null, String(args.new))),

  emailChange: (_parent: unknown, args: Args, context: GraphQLContext) => accountPayload(context, (userId) => changeAccountEmail(userId, String(args.newEmail))),

  sessionEnd: (_parent: unknown, args: Args, context: GraphQLContext) =>
    accountPayload(context, (userId) => (isUuid(String(args.id)) ? endAccountSession(userId, String(args.id)) : Promise.resolve([]))),

  sessionsEndOthers: (_parent: unknown, _args: Args, context: GraphQLContext) => accountPayload(context, (userId, sessionId) => endOtherAccountSessions(userId, sessionId)),

  async workspaceCreate(_parent: unknown, args: Args, context: GraphQLContext) {
    const { userId } = login(context);
    const user = await founderOf(userId);
    const { workspace, errors } = await createWorkspace({ userId, email: user.email, fullName: user.fullName, ip: clientIp(context.request) }, args.input as WorkspaceInput);
    return { workspace: workspace && { ...workspace, url: `${config().APP_URL}/t/${workspace.slug}` }, errors };
  },
};

/** The value of a cookie in a request. */
function cookieValue(request: Request, name: string): string | null {
  const value = request.headers
    .get("cookie")
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([key]) => key === name)?.[1];
  return value ? decodeURIComponent(value) : null;
}

/** The context of a signed-in login on the account pages, or null. It has no company and no permission of a role. */
export function accountContext(session: { id: string; userId: string } | null, requestId: string): RequestContext | null {
  return session ? { tenantId: "", actor: { type: "member", id: session.userId }, requestId, now: new Date(), can: () => false, sessionId: session.id } : null;
}

/** Finds the login of a request to /account/graphql from its session cookie. Cost: one short transaction. */
export async function authenticateAccount(request: Request): Promise<RequestContext | null> {
  return accountContext(await sessionOfToken(cookieValue(request, SESSION_COOKIE)), "");
}
