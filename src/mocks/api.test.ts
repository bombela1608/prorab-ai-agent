import { readFileSync } from "node:fs";
import { execute, parse } from "graphql";
import { beforeEach, describe, expect, it } from "vitest";
import { DOCX } from "@/modules/files/rules";
import type { GraphQLContext } from "@/platform/graphql/context";
import { config } from "@/platform/config";
import { newId } from "@/platform/ids";
import { dateInZone } from "@/platform/time/zones";
import { MOCK_ERROR_HEADER, mockAccountSchema, mockSession, mockStaffSchema, resetMock, storeOf } from "./api";
import { putMockFile } from "./files";
import { DEMO_LOGINS, DEMO_TENANT, MOCK_ACCOUNT, TENANTS } from "./fixtures";
import { parsePermissionTable, type RoleName } from "./roles";

function context(role: RoleName | null, headers: Record<string, string> = {}, slug = "alpha"): GraphQLContext {
  return {
    requestId: "test",
    request: new Request("http://test/", { headers }),
    session: role ? mockSession(slug, role) : null,
    idempotencyKey: null,
  };
}

async function run(query: string, role: RoleName | null = "Owner", variables: Record<string, unknown> = {}, headers: Record<string, string> = {}) {
  const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue: context(role, headers) });
  // The endpoint puts the code of an AppError into extensions; executed directly, it is on the original error.
  const errors = result.errors?.map((error) => ({ message: error.message, extensions: { code: (error.originalError as { code?: string } | undefined)?.code } }));
  return JSON.parse(JSON.stringify({ data: result.data, errors })) as { data?: Record<string, never>; errors?: { message: string; extensions?: { code?: string } }[] };
}

const LIST = "query($search: String, $after: String) { employees(search: $search, first: 50, after: $after) { nodes { id fullName version } pageInfo { hasNextPage endCursor } } }";
const SAVE =
  "mutation($id: ID, $input: EmployeeInput!, $version: Int) { employeeSave(id: $id, input: $input, version: $version) { employee { id fullName position version } errors { code reason field } } }";

beforeEach(() => resetMock());

describe("roles of the mock", () => {
  it("come from the permissions table, with own scope", () => {
    const roles = parsePermissionTable(readFileSync("docs/api/permissions.md", "utf8"));
    expect(roles.Owner.some((entry) => entry.permission === "billing.manage")).toBe(true);
    expect(roles.Specialist).toContainEqual({ permission: "employee.read", scope: "OWN" });
    expect(roles.Finance.some((entry) => entry.permission === "employee.read")).toBe(false);
    expect(roles.HR).toContainEqual({ permission: "self.read", scope: "ALL" });
  });
});

describe("mock API", () => {
  it("lists employees by name, 50 at a time", async () => {
    const first = await run(LIST);
    const page = first.data!.employees as { nodes: { fullName: string }[]; pageInfo: { hasNextPage: boolean; endCursor: string } };
    expect(page.nodes).toHaveLength(50);
    expect(page.nodes[0].fullName).toBe("Alex Adams");
    expect(page.pageInfo.hasNextPage).toBe(true);
    const second = await run(LIST, "Owner", { after: page.pageInfo.endCursor });
    expect((second.data!.employees as { nodes: unknown[]; pageInfo: { hasNextPage: boolean } }).pageInfo.hasNextPage).toBe(false);
  });

  it("searches name and position", async () => {
    const result = await run(LIST, "Owner", { search: "courier" });
    expect((result.data!.employees as { nodes: { fullName: string }[] }).nodes.map((node) => node.fullName)).toEqual(["Ivan Petrov"]);
  });

  it("shows a specialist only their own employee", async () => {
    const result = await run(LIST, "Specialist");
    expect((result.data!.employees as { nodes: { fullName: string }[] }).nodes.map((node) => node.fullName)).toEqual(["Dina Roy"]);
  });

  it("checks the permission and the session", async () => {
    expect((await run(LIST, "Finance")).errors?.[0].extensions?.code).toBe("FORBIDDEN");
    expect((await run(LIST, null)).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
    expect((await run(SAVE, "Operations", { input: { fullName: "X" } })).errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });

  it("adds and changes an employee, and refuses an old version with the current record", async () => {
    const created = (await run(SAVE, "Owner", { input: { fullName: "  New Person ", position: "Roofer" } })).data!.employeeSave as {
      employee: { id: string; fullName: string; version: number };
    };
    expect(created.employee).toMatchObject({ fullName: "New Person", version: 1 });

    const changed = (await run(SAVE, "Owner", { id: created.employee.id, version: 1, input: { fullName: "New Person", position: "Foreman" } })).data!.employeeSave;
    expect(changed).toMatchObject({ employee: { position: "Foreman", version: 2 }, errors: [] });

    const old = (await run(SAVE, "Owner", { id: created.employee.id, version: 1, input: { fullName: "Late" } })).data!.employeeSave;
    expect(old).toMatchObject({ employee: { position: "Foreman", version: 2 }, errors: [{ code: "CONFLICT", reason: "version_old" }] });
  });

  it("refuses an empty or too long name at the field", async () => {
    expect((await run(SAVE, "Owner", { input: { fullName: "  " } })).data!.employeeSave).toMatchObject({
      employee: null,
      errors: [{ code: "VALIDATION", reason: "required", field: ["input", "fullName"] }],
    });
    expect((await run(SAVE, "Owner", { input: { fullName: "x".repeat(201) } })).data!.employeeSave).toMatchObject({ errors: [{ reason: "too_long" }] });
  });

  it("answers with the error that X-Mock-Error asks for", async () => {
    const payload = await run(SAVE, "Owner", { input: { fullName: "X" } }, { [MOCK_ERROR_HEADER]: "CONFLICT/time_taken" });
    expect(payload.data!.employeeSave).toMatchObject({ errors: [{ code: "CONFLICT", reason: "time_taken" }] });
    const topLevel = await run(LIST, "Owner", {}, { [MOCK_ERROR_HEADER]: "INTERNAL" });
    expect(topLevel.errors?.[0].extensions?.code).toBe("INTERNAL");
  });

  it("lists the companies of the login", async () => {
    const result = await execute({ schema: mockAccountSchema, document: parse("{ account { memberships { tenantSlug roleName } } }"), contextValue: context("HR") });
    expect(JSON.parse(JSON.stringify(result.data))).toEqual({
      account: { memberships: [{ tenantSlug: "alpha", roleName: "HR" }, { tenantSlug: "beta", roleName: "Owner" }] },
    });
  });
});

describe("uploads of the mock", () => {
  const UPLOAD = 'mutation { uploadCreate(name: "meter.png", mimeType: "image/png", size: 16) { uploadTicket { uploadUrl } errors { code } } }';
  const upload = async (url: string) => {
    const contextValue: GraphQLContext = { requestId: "test", request: new Request(url), session: mockSession("alpha", "Owner"), idempotencyKey: null };
    const result = await execute({ schema: mockStaffSchema, document: parse(UPLOAD), contextValue });
    return (result.data as { uploadCreate: { uploadTicket: { uploadUrl: string } } }).uploadCreate.uploadTicket.uploadUrl;
  };

  // #230: a dev server on another port than APP_URL refused every upload with "No connection".
  it("give an upload link on the server that took the request", async () => {
    expect(await upload("http://localhost:3294/t/alpha/graphql")).toMatch(/^http:\/\/localhost:3294\/mock\/files\/[^/]+$/);
  });

  it("fall back to APP_URL for a request made in the same process", async () => {
    expect(await upload("http://internal/t/alpha/graphql")).toMatch(new RegExp(`^${config().APP_URL}/mock/files/`));
  });

  // #210: as the server, the mock takes documents for AI, and no record takes them as attachments.
  it("take a Word, text or Markdown file, and refuse to attach it to a record", async () => {
    const contextValue: GraphQLContext = { requestId: "test", request: new Request("http://localhost:3000/t/alpha/graphql"), session: mockSession("alpha", "Owner"), idempotencyKey: null };
    const run = async (query: string) => JSON.parse(JSON.stringify((await execute({ schema: mockStaffSchema, document: parse(query), contextValue })).data));
    for (const mimeType of [DOCX, "text/plain", "text/markdown"]) {
      const answer = await run(`mutation { uploadCreate(name: "Prices", mimeType: "${mimeType}", size: 6) { uploadTicket { fileId } errors { code } } }`);
      expect(answer.uploadCreate.errors).toEqual([]);
      const fileId = answer.uploadCreate.uploadTicket.fileId;
      putMockFile(fileId, new TextEncoder().encode("Prices"), mimeType);
      const attach = await run(`mutation { attachmentAdd(subject: { type: SALES_ORDER, id: "${newId()}" }, fileId: "${fileId}", visibility: INTERNAL) { errors { code reason } } }`);
      expect(attach.attachmentAdd.errors).toEqual([{ code: "GUARD_FAILED", reason: "file_refused" }]);
    }
  });
});

describe("the demo company of the mock (PILOT-F10)", () => {
  const runIn = async (slug: string, role: RoleName, query: string, variables: Record<string, unknown> = {}) => {
    const result = await execute({ schema: mockStaffSchema, document: parse(query), variableValues: variables, contextValue: context(role, {}, slug) });
    return JSON.parse(JSON.stringify(result)) as { data?: Record<string, never>; errors?: unknown[] };
  };

  it("says isDemo, and refuses every change with READ_ONLY and the reason demo", async () => {
    expect((await runIn(DEMO_TENANT.slug, "Owner", "{ tenant { isDemo } }")).data).toEqual({ tenant: { isDemo: true } });
    const saved = await runIn(DEMO_TENANT.slug, "Owner", SAVE, { input: { fullName: "Lee Chan" } });
    expect(saved.data).toEqual({ employeeSave: { employee: null, errors: [{ code: "READ_ONLY", reason: "demo", field: null }] } });
  });

  it("leaves other companies as they are", async () => {
    expect((await runIn("beta", "Owner", "{ tenant { isDemo } }")).data).toEqual({ tenant: { isDemo: false } });
    const saved = await runIn("beta", "Owner", SAVE, { input: { fullName: "Lee Chan" } });
    expect((saved.data!.employeeSave as { errors: unknown[] }).errors).toEqual([]);
  });

  it("has the example records of alpha, with Anna Lopez as the owner and the members at demo.example", async () => {
    const names = (await runIn(DEMO_TENANT.slug, "Owner", LIST)).data!.employees as { nodes: { fullName: string }[] };
    expect(names.nodes.map((node) => node.fullName)).toContain("Anna Lopez");
    expect(names.nodes.map((node) => node.fullName)).not.toContain(MOCK_ACCOUNT.fullName);
    const members = storeOf(DEMO_TENANT.id).all("Employee").map((employee) => (employee.membership as { email: string } | null)?.email);
    expect(members).toEqual(expect.arrayContaining([DEMO_LOGINS.owner.email, DEMO_LOGINS.specialist.email]));
    expect(storeOf(DEMO_TENANT.id).all("SalesOrder").length).toBe(storeOf(TENANTS[0].id).all("SalesOrder").length);
  });

  it("gives Dina Roy, the specialist, visits today", () => {
    const dina = storeOf(DEMO_TENANT.id).all("Employee").find((employee) => employee.fullName === DEMO_LOGINS.specialist.fullName)!;
    const zone = String(storeOf(DEMO_TENANT.id).all("Location")[0].timeZone);
    const today = dateInZone(new Date(), zone);
    const visits = storeOf(DEMO_TENANT.id)
      .all("Appointment")
      .filter((visit) => (visit.assignees as { id: string }[]).some((employee) => employee.id === dina.id) && dateInZone(new Date(String(visit.startsAt)), zone) === today);
    expect(visits.length).toBeGreaterThan(0);
  });
});
