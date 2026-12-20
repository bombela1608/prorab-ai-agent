import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import type { GraphQLContext } from "@/platform/graphql/context";
import { mockSession, mockSessionOf, mockStaffSchema, resetMock } from "./api";
import { authState, startSession } from "./auth";
import { MOCK_ACCOUNT, TENANTS } from "./fixtures";
import type { RoleName } from "./roles";

// #182: the team mock answers as the server (src/modules/team/commands.ts), so the members pages are tested as they run.

async function run<Data>(query: string, variables: Record<string, unknown> = {}, role: RoleName = "Owner") {
  const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://test/"), session: mockSession("alpha", role), idempotencyKey: null };
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue });
  if (result.errors) throw result.errors[0];
  return JSON.parse(JSON.stringify(result.data)) as Data;
}

type Member = { id: string; name: string; email: string; version: number; status: string };
type Payload = { membership: Member | null; errors: { code: string; reason: string | null; details: unknown }[] };

const MEMBERS = "{ members(first: 100) { nodes { id name email version status } } }";
const ROLES = "{ roles { id name } }";
const ROLE_SET = "mutation($id: ID!, $roleId: ID!, $version: Int) { memberRoleSet(id: $id, roleId: $roleId, version: $version) { membership { id version status } errors { code reason details } } }";
const SUSPEND = "mutation($id: ID!, $version: Int) { memberSuspend(id: $id, version: $version) { membership { id version status } errors { code reason details } } }";
const REMOVE = "mutation($id: ID!) { memberRemove(id: $id) { membership { id version status } errors { code reason details } } }";
const INVITE = "mutation($email: String!, $roleId: ID!) { memberInvite(email: $email, roleId: $roleId) { membership { id version status } errors { code reason details } } }";

const member = async (name: string) => (await run<{ members: { nodes: Member[] } }>(MEMBERS)).members.nodes.find((node) => node.name === name)!;
const roleId = async (name: RoleName) => (await run<{ roles: { id: string; name: string }[] }>(ROLES)).roles.find((role) => role.name === name)!.id;
const errors = (payload: Record<string, Payload>) => Object.values(payload)[0].errors.map(({ code, reason }) => ({ code, reason }));

beforeEach(() => resetMock());

describe("team mock, as the server answers", () => {
  it("refuses a change of a member that was changed in the meantime", async () => {
    const dina = await member("Dina Roy");
    const specialist = await roleId("Specialist");
    expect(errors(await run(ROLE_SET, { id: dina.id, roleId: specialist, version: dina.version }))).toEqual([]);
    expect(errors(await run(ROLE_SET, { id: dina.id, roleId: specialist, version: dina.version }))).toEqual([{ code: "CONFLICT", reason: "version_old" }]);
    expect(errors(await run(SUSPEND, { id: dina.id, version: dina.version }))).toEqual([{ code: "CONFLICT", reason: "version_old" }]);
  });

  it("gives a removed member no role", async () => {
    const dina = await member("Dina Roy");
    expect(errors(await run(REMOVE, { id: dina.id }))).toEqual([]);
    expect(errors(await run(ROLE_SET, { id: dina.id, roleId: await roleId("Admin") }))).toEqual([{ code: "INVALID_TRANSITION", reason: null }]);
  });

  it("answers an email that is a member without details", async () => {
    const dina = await member("Dina Roy");
    const answer = await run<{ memberInvite: Payload }>(INVITE, { email: dina.email, roleId: await roleId("Specialist") });
    expect(answer.memberInvite.errors).toEqual([{ code: "CONFLICT", reason: "already_member", details: null }]);
  });

  it("lets only an owner invite a removed owner again", async () => {
    const sam = await member("Sam Ortiz");
    expect(errors(await run(ROLE_SET, { id: sam.id, roleId: await roleId("Owner") }))).toEqual([]);
    expect(errors(await run(REMOVE, { id: sam.id }))).toEqual([]);
    const specialist = await roleId("Specialist");
    expect(errors(await run(INVITE, { email: sam.email, roleId: specialist }, "Admin"))).toEqual([{ code: "FORBIDDEN", reason: "owner_only" }]);
    expect(errors(await run(INVITE, { email: sam.email, roleId: specialist }))).toEqual([]);
  });

  it("gives a login that joined its own member id, not the one of its role (#159)", async () => {
    const login = { ...authState().logins.get(MOCK_ACCOUNT.id)!, id: "joined-login", email: "joined@alpha.example", fullName: "Jo Ined", memberships: [{ tenantId: TENANTS[0].id, role: "Specialist" as RoleName }] };
    authState().logins.set(login.id, login);
    const session = mockSessionOf(startSession(login.id, "Chrome, Mac").id, "alpha")!;
    const joined = (await run<{ members: { nodes: Member[] } }>(MEMBERS)).members.nodes.find((node) => node.email === login.email)!;
    expect(session.actor.id).toBe(joined.id);
    expect(session.actor.id).not.toBe(mockSession("alpha", "Specialist")!.actor.id);
  });
});

