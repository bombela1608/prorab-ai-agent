import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { POST as signUp } from "@/app/auth/sign-up/route";
import { TERMS_VERSION } from "@/app/terms/version";
import { SESSION_COOKIE } from "@/modules/identity/rules";
import { sendAccountMessages } from "@/modules/identity/send-messages";
import { createDatabase } from "@/platform/db";
import { createSmtpEmailSender } from "@/platform/email/smtp";
import { newId } from "@/platform/ids";
import { fireDueTimers } from "@/platform/transitions/timers";
import { account, addMember, APP, createLogin, createStaffCompany, staff, uniqueEmail, type TestLogin } from "../../../test/staff";
import { INVITATION_DAYS } from "./rules";
import { queueInvitationEmail } from "./invitations";

// MVP-B4 through HTTP: the staff endpoint with the session cookie, the account endpoint, sign-up from the link, and the
// worker's steps (the event handler, the sending, the timer) called directly. Emails are read from Mailpit.

const owner = createDatabase(inject("ownerDatabaseUrl"));
const mail = inject("mail");
let sender: ReturnType<typeof createSmtpEmailSender>;

beforeAll(async () => {
  sender = createSmtpEmailSender({ host: mail.host, port: mail.smtpPort, secure: false, from: "no-reply@test.example" });
});

afterAll(async () => {
  await owner.$disconnect();
});

const DAY_MS = 86_400_000;
const PASSWORD = "a long enough password";

const ME = "{ me { id name email status role { key } employee { id fullName } } }";
const MEMBERS = "{ members { nodes { id email status name allowedEvents invitationExpiresAt role { key } locations { id } } totalCount } }";
const ROLES = "{ roles { id key name permissions { permission scope } } }";
const EMPLOYEES = "query($locationId: ID) { employees(locationId: $locationId) { nodes { id fullName membership { id } } totalCount } }";
const PAYLOAD = "membership { id email status version role { key } locations { id } } errors { code reason field }";
const INVITE = `mutation($email: String!, $roleId: ID!, $locationIds: [ID!], $employeeId: ID) { memberInvite(email: $email, roleId: $roleId, locationIds: $locationIds, employeeId: $employeeId) { ${PAYLOAD} } }`;
const REINVITE = `mutation($id: ID!, $roleId: ID!) { memberReinvite(id: $id, roleId: $roleId) { ${PAYLOAD} } }`;
const REVOKE = `mutation($id: ID!) { memberInvitationRevoke(id: $id) { ${PAYLOAD} } }`;
const ROLE_SET = `mutation($id: ID!, $roleId: ID!, $locationIds: [ID!]) { memberRoleSet(id: $id, roleId: $roleId, locationIds: $locationIds) { ${PAYLOAD} } }`;
const SUSPEND = `mutation($id: ID!) { memberSuspend(id: $id) { ${PAYLOAD} } }`;
const RESTORE = `mutation($id: ID!) { memberRestore(id: $id) { ${PAYLOAD} } }`;
const REMOVE = `mutation($id: ID!, $reassignToId: ID) { memberRemove(id: $id, reassignToId: $reassignToId) { ${PAYLOAD} } }`;
const EMPLOYEE_SAVE = "mutation($id: ID, $input: EmployeeInput!) { employeeSave(id: $id, input: $input) { employee { id fullName } errors { code reason field } } }";
const INVITATION = "query($token: String!) { invitation(token: $token) { tenantName roleName email expiresAt } }";
const ACCEPT = "mutation($token: String!) { invitationAccept(token: $token) { accountMembership { tenantSlug roleName status } errors { code reason } } }";

/** A company with its founder as owner, and the ids of its roles by key. */
async function company() {
  const founder = await createLogin(owner, "Olivia Owner");
  const { id, slug } = await createStaffCompany(owner, founder);
  const roles = Object.fromEntries((await owner.role.findMany({ where: { tenantId: id } })).map((role) => [role.key, role.id])) as Record<string, string>;
  const founderMembership = await owner.membership.findFirstOrThrow({ where: { tenantId: id, userId: founder.userId } });
  return { id, slug, founder, roles, founderMembershipId: founderMembership.id };
}

/** What the worker does after an invitation: the handler queues the email of each event, then the email is sent. */
async function deliverInvitations(membershipId: string): Promise<void> {
  const events = await owner.outboxEvent.findMany({ where: { entityId: membershipId }, orderBy: { createdAt: "asc" } });
  for (const event of events) {
    if (event.eventType !== "membership.created" && event.eventType !== "membership.reinvited") continue;
    const payload = event.payload as { occurredAt: string; data: Record<string, unknown> };
    await queueInvitationEmail({
      id: event.id,
      type: event.eventType,
      tenantId: event.tenantId,
      occurredAt: new Date(payload.occurredAt),
      entity: { type: event.entityType, id: event.entityId },
      data: payload.data,
    });
  }
  while ((await sendAccountMessages(new Date(), sender)) > 0);
}

/** How long a test waits for an email: another test file may have taken the message and still be sending it. */
const MAIL_WAIT_MS = 5_000;
const MAIL_POLL_MS = 100;

/** The invitation emails to the address, the newest first, with the token of each link. Waits until there are `count`. */
async function invitationsTo(email: string, count = 1): Promise<{ subject: string; token: string }[]> {
  const until = Date.now() + MAIL_WAIT_MS;
  for (;;) {
    const found = await readInvitations(email);
    if (found.length >= count || Date.now() > until) return found;
    await new Promise((resolve) => setTimeout(resolve, MAIL_POLL_MS));
  }
}

async function readInvitations(email: string): Promise<{ subject: string; token: string }[]> {
  const search = await fetch(`${mail.api}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
  const { messages } = (await search.json()) as { messages: { ID: string; Subject: string }[] };
  const found = [];
  for (const { ID, Subject } of messages) {
    const { Text } = (await (await fetch(`${mail.api}/api/v1/message/${ID}`)).json()) as { Text: string };
    const match = new RegExp(`${APP}/account/invite/([A-Za-z0-9_-]+)`).exec(Text);
    if (match) found.push({ subject: Subject, token: match[1] });
  }
  return found;
}

async function invite(slug: string, as: TestLogin, variables: Record<string, unknown>) {
  const answer = await staff(slug, as.cookie, INVITE, variables);
  expect(answer.errors).toBeUndefined();
  return answer.data!.memberInvite as { membership: { id: string; status: string } | null; errors: { code: string; reason?: string; field?: string[] }[] };
}

describe("a login with roles in two companies", () => {
  it("has in each company only the rights of its role there", async () => {
    const alpha = await company();
    const beta = await company();
    const kim = await createLogin(owner, "Kim Park");
    await addMember(owner, alpha.id, kim, "finance");
    await addMember(owner, beta.id, kim, "admin");

    expect((await staff(alpha.slug, kim.cookie, ME)).data?.me).toMatchObject({ email: kim.email, status: "ACTIVE", role: { key: "finance" } });
    expect((await staff(beta.slug, kim.cookie, ME)).data?.me).toMatchObject({ role: { key: "admin" } });
    // Finance may not read members in alpha; Admin may in beta.
    expect((await staff(alpha.slug, kim.cookie, MEMBERS)).errors?.[0].extensions?.code).toBe("FORBIDDEN");
    expect((await staff(beta.slug, kim.cookie, MEMBERS)).data?.members.totalCount).toBe(2);
    // Finance may read no employees; Admin all of beta's.
    expect((await staff(alpha.slug, kim.cookie, EMPLOYEES)).errors?.[0].extensions?.code).toBe("FORBIDDEN");
    expect((await staff(beta.slug, kim.cookie, EMPLOYEES)).data?.employees.totalCount).toBe(2);
    // A company without membership looks like an unknown one, and without a session nobody is signed in.
    const gamma = await company();
    expect((await staff(gamma.slug, kim.cookie, ME)).errors?.[0].extensions?.code).toBe("NOT_FOUND");
    expect((await staff("no-such-company", kim.cookie, ME)).errors?.[0].extensions?.code).toBe("NOT_FOUND");
    expect((await staff(alpha.slug, null, ME)).errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
  });
});

describe("an invitation", () => {
  it("is for one email: another login cannot accept it, the invited one joins and gets the employee", async () => {
    const { slug, founder, roles, id: tenantId } = await company();
    const email = uniqueEmail("kim");
    const invited = await invite(slug, founder, { email: email.toUpperCase(), roleId: roles.finance });
    expect(invited.errors).toEqual([]);
    expect(invited.membership).toMatchObject({ email, status: "INVITED" });
    const membershipId = invited.membership!.id;

    await deliverInvitations(membershipId);
    const [sent] = await invitationsTo(email);
    expect(sent.subject).toBe(`Olivia Owner invited you to Company ${slug}`);

    // The page of the link needs no sign-in.
    const shown = await account(null, INVITATION, { token: sent.token });
    expect(shown.data?.invitation).toMatchObject({ tenantName: `Company ${slug}`, roleName: "Finance", email });

    const stranger = await createLogin(owner, "Sam Other");
    const refused = await account(stranger.cookie, ACCEPT, { token: sent.token });
    expect(refused.data?.invitationAccept).toEqual({ accountMembership: null, errors: [{ code: "FORBIDDEN", reason: "other_email" }] });
    expect((await staff(slug, stranger.cookie, ME)).errors?.[0].extensions?.code).toBe("NOT_FOUND");

    // Sign-up from the link verifies the email and signs the person in. Accepting is a second call.
    const response = await signUp(
      new Request(`${APP}/auth/sign-up`, {
        method: "POST",
        // An address of its own: requests without one share a key of the sign-up limit.
        headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.44" },
        body: JSON.stringify({ email, password: PASSWORD, full_name: "Kim Park", terms_version: TERMS_VERSION, invitation_token: sent.token }),
      }),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ status: "signed_in" });
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${SESSION_COOKIE}=`))!.split(";")[0].split("=")[1];
    expect((await staff(slug, cookie, ME)).errors?.[0].extensions?.code).toBe("NOT_FOUND");

    const accepted = await account(cookie, ACCEPT, { token: sent.token });
    expect(accepted.data?.invitationAccept).toEqual({ accountMembership: { tenantSlug: slug, roleName: "Finance", status: "ACTIVE" }, errors: [] });
    expect((await staff(slug, cookie, ME)).data?.me).toMatchObject({ email, role: { key: "finance" }, employee: { fullName: "Kim Park" } });
    // The link works once.
    expect((await account(null, INVITATION, { token: sent.token })).data?.invitation).toBeNull();
    expect(await owner.auditLog.count({ where: { tenantId, entityId: membershipId } })).toBe(2);
  });

  it("links the employee it names, and refuses an email that is already invited", async () => {
    const { slug, founder, roles } = await company();
    const kim = await createLogin(owner, "Kim Login");
    const employee = (await staff(slug, founder.cookie, EMPLOYEE_SAVE, { input: { fullName: "Kim Field" } })).data!.employeeSave.employee as { id: string };
    const invited = await invite(slug, founder, { email: kim.email, roleId: roles.specialist, employeeId: employee.id });
    expect(invited.errors).toEqual([]);
    expect((await invite(slug, founder, { email: kim.email, roleId: roles.admin })).errors).toEqual([{ code: "CONFLICT", reason: "already_member", field: ["email"] }]);

    await deliverInvitations(invited.membership!.id);
    const [sent] = await invitationsTo(kim.email);
    expect((await account(kim.cookie, ACCEPT, { token: sent.token })).data?.invitationAccept.errors).toEqual([]);
    // The specialist sees only their own employee: the one the invitation named.
    const own = (await staff(slug, kim.cookie, EMPLOYEES)).data?.employees;
    expect(own).toEqual({ nodes: [{ id: employee.id, fullName: "Kim Field", membership: { id: invited.membership!.id } }], totalCount: 1 });
  });

  it("stops working when it is sent again, withdrawn or older than 7 days", async () => {
    const { slug, founder, roles, id: tenantId } = await company();
    const email = uniqueEmail("lee");
    const membershipId = (await invite(slug, founder, { email, roleId: roles.operations })).membership!.id;
    await deliverInvitations(membershipId);
    const [first] = await invitationsTo(email);

    const again = (await staff(slug, founder.cookie, REINVITE, { id: membershipId, roleId: roles.operations })).data?.memberReinvite;
    expect(again).toMatchObject({ membership: { status: "INVITED" }, errors: [] });
    // The old link stops at once, before the new email is sent.
    expect((await account(null, INVITATION, { token: first.token })).data?.invitation).toBeNull();
    await deliverInvitations(membershipId);
    const second = (await invitationsTo(email, 2)).find((entry) => entry.token !== first.token)!;
    expect((await account(null, INVITATION, { token: second.token })).data?.invitation).toMatchObject({ email });

    expect((await staff(slug, founder.cookie, REVOKE, { id: membershipId })).data?.memberInvitationRevoke).toMatchObject({ membership: { status: "REMOVED" }, errors: [] });
    expect((await account(null, INVITATION, { token: second.token })).data?.invitation).toBeNull();

    // Invited again, the same member waits; after 7 days the timer ends the invitation.
    const reinvited = await invite(slug, founder, { email, roleId: roles.hr });
    expect(reinvited.membership).toMatchObject({ id: membershipId, status: "INVITED", role: { key: "hr" } });
    await deliverInvitations(membershipId);
    const third = (await invitationsTo(email, 3)).find((entry) => entry.token !== first.token && entry.token !== second.token)!;
    // The timers are moved into the past rather than the clock forward, so the timers of other tests stay as they are.
    const timers = await owner.timer.findMany({ where: { tenantId, entityId: membershipId }, orderBy: { fireAt: "asc" } });
    expect(timers).toHaveLength(3);
    expect(timers[2].fireAt.getTime() - Date.now()).toBeGreaterThan((INVITATION_DAYS - 1) * DAY_MS);
    // #137: a new invitation ends the timers of the earlier ones, rather than leaving them to be refused when they fire.
    expect(timers.map((timer) => timer.doneAt !== null)).toEqual([true, true, false]);
    const due = (timer: { id: string }) => owner.timer.update({ where: { id: timer.id }, data: { fireAt: new Date(Date.now() - 1000) } });
    // The timer of the first invitation does nothing: the invitation was sent again since.
    await due(timers[0]);
    while ((await fireDueTimers(new Date(), { tenantId })) > 0);
    expect(await owner.membership.findUniqueOrThrow({ where: { id: membershipId } })).toMatchObject({ status: "invited" });
    await due(timers[2]);
    while ((await fireDueTimers(new Date(), { tenantId })) > 0);
    expect(await owner.membership.findUniqueOrThrow({ where: { id: membershipId } })).toMatchObject({ status: "removed" });
    expect((await account(null, INVITATION, { token: third.token })).data?.invitation).toBeNull();
    expect(await owner.stateTransition.count({ where: { tenantId, entityId: membershipId, event: "invitation_expired" } })).toBe(1);
  });
});

describe("an invitation of a company that is closing (#325)", () => {
  it("sends no email, and its link no longer works", async () => {
    const { slug, founder, roles, id: tenantId } = await company();
    const email = uniqueEmail("cleo");
    const invited = await invite(slug, founder, { email, roleId: roles.finance });
    const membershipId = invited.membership!.id;
    // An invitation sent, then one waiting for the worker when the company starts closing.
    await deliverInvitations(membershipId);
    const [sent] = await invitationsTo(email);
    await owner.tenant.update({ where: { id: tenantId }, data: { status: "closing" } });
    const before = await owner.accountMessage.count({ where: { email } });
    await deliverInvitations(membershipId);
    expect(await owner.accountMessage.count({ where: { email } })).toBe(before);
    expect((await account(null, INVITATION, { token: sent.token })).data?.invitation).toBeNull();
  });
});

describe("members", () => {
  it("lose access with the next request when suspended or removed; the employee stays", async () => {
    const { slug, founder, founderMembershipId } = await company();
    const kim = await createLogin(owner, "Kim Park");
    const { membershipId, employeeId } = await (async () => {
      const tenant = await owner.tenant.findUniqueOrThrow({ where: { slug } });
      return addMember(owner, tenant.id, kim, "operations");
    })();
    expect((await staff(slug, kim.cookie, ME)).data?.me.status).toBe("ACTIVE");

    expect((await staff(slug, founder.cookie, SUSPEND, { id: membershipId })).data?.memberSuspend).toMatchObject({ membership: { status: "SUSPENDED" }, errors: [] });
    expect((await staff(slug, kim.cookie, ME)).errors?.[0].extensions?.code).toBe("NOT_FOUND");
    expect((await staff(slug, founder.cookie, RESTORE, { id: membershipId })).data?.memberRestore.errors).toEqual([]);
    expect((await staff(slug, kim.cookie, ME)).data?.me.status).toBe("ACTIVE");

    // Removing needs another active member to take over, or nobody.
    expect((await staff(slug, founder.cookie, REMOVE, { id: membershipId, reassignToId: membershipId })).data?.memberRemove.errors).toEqual([
      { code: "VALIDATION", reason: "invalid", field: ["reassignToId"] },
    ]);
    expect((await staff(slug, founder.cookie, REMOVE, { id: membershipId, reassignToId: founderMembershipId })).data?.memberRemove).toMatchObject({
      membership: { status: "REMOVED" },
      errors: [],
    });
    expect((await staff(slug, kim.cookie, ME)).errors?.[0].extensions?.code).toBe("NOT_FOUND");
    expect(await owner.employee.findUniqueOrThrow({ where: { id: employeeId } })).toMatchObject({ membershipId });
  });

  it("keep the last owner, and only an owner may touch an owner", async () => {
    const { slug, founder, roles, founderMembershipId, id: tenantId } = await company();
    const adam = await createLogin(owner, "Adam Admin");
    const admin = await addMember(owner, tenantId, adam, "admin");

    for (const [query, name] of [
      [SUSPEND, "memberSuspend"],
      [REMOVE, "memberRemove"],
    ] as const) {
      expect((await staff(slug, founder.cookie, query, { id: founderMembershipId })).data?.[name].errors).toEqual([{ code: "GUARD_FAILED", reason: "last_owner", field: null }]);
    }
    expect((await staff(slug, founder.cookie, ROLE_SET, { id: founderMembershipId, roleId: roles.admin })).data?.memberRoleSet.errors).toEqual([
      { code: "GUARD_FAILED", reason: "last_owner", field: null },
    ]);

    // An admin may not make, change or remove an owner.
    const asAdmin = (query: string, variables: Record<string, unknown>) => staff(slug, adam.cookie, query, variables);
    expect((await asAdmin(ROLE_SET, { id: admin.membershipId, roleId: roles.owner })).data?.memberRoleSet.errors).toEqual([{ code: "FORBIDDEN", reason: "owner_only", field: null }]);
    expect((await asAdmin(INVITE, { email: uniqueEmail("x"), roleId: roles.owner })).data?.memberInvite.errors).toEqual([{ code: "FORBIDDEN", reason: "owner_only", field: null }]);
    expect((await asAdmin(SUSPEND, { id: founderMembershipId })).data?.memberSuspend.errors).toEqual([{ code: "FORBIDDEN", reason: "owner_only", field: null }]);

    // With a second owner, the first may step down.
    expect((await staff(slug, founder.cookie, ROLE_SET, { id: admin.membershipId, roleId: roles.owner })).data?.memberRoleSet.errors).toEqual([]);
    expect((await staff(slug, founder.cookie, ROLE_SET, { id: founderMembershipId, roleId: roles.admin })).data?.memberRoleSet).toMatchObject({
      membership: { role: { key: "admin" } },
      errors: [],
    });
    const changes = await owner.auditLog.findMany({ where: { tenantId, action: "member.role_set" }, orderBy: { createdAt: "asc" } });
    // Each entry keeps the id of its request, so support can find the request of a change and its logs.
    expect(changes.map((entry) => entry.requestId)).not.toContain(null);
    expect(changes.map((entry) => [entry.entityId, entry.before, entry.after])).toEqual([
      [admin.membershipId, { roleId: roles.admin, locationIds: [] }, { roleId: roles.owner, locationIds: [] }],
      [founderMembershipId, { roleId: roles.owner, locationIds: [] }, { roleId: roles.admin, locationIds: [] }],
    ]);
  });

  it("keep one owner when two owners take each other out at the same time", async () => {
    const { slug, founder, founderMembershipId, id: tenantId } = await company();
    const bo = await createLogin(owner, "Bo Both");
    const second = await addMember(owner, tenantId, bo, "owner");
    const activeOwners = () => owner.membership.count({ where: { tenantId, isOwner: true, status: "active" } });
    // Each count saw the other owner as active, so both could pass. A race shows in some rounds, not each.
    for (let round = 0; round < 10; round += 1) {
      const [first, other] = await Promise.all([
        staff(slug, founder.cookie, SUSPEND, { id: second.membershipId }),
        staff(slug, bo.cookie, SUSPEND, { id: founderMembershipId }),
      ]);
      expect([first.data?.memberSuspend.errors, other.data?.memberSuspend.errors].filter((errors) => errors?.length === 0)).toHaveLength(1);
      expect(await activeOwners()).toBe(1);
      const [stays, suspended] = first.data?.memberSuspend.errors.length === 0 ? [founder, second.membershipId] : [bo, founderMembershipId];
      expect((await staff(slug, stays.cookie, RESTORE, { id: suspended })).data?.memberRestore.errors).toEqual([]);
    }
  });

  it("come back with the role of the new invitation; a removed owner is no owner until an owner says so", async () => {
    const { slug, founder, roles, id: tenantId } = await company();
    const bo = await createLogin(owner, "Bo Second");
    const second = await addMember(owner, tenantId, bo, "owner");
    const adam = await createLogin(owner, "Adam Admin");
    await addMember(owner, tenantId, adam, "admin");
    const asAdmin = (query: string, variables: Record<string, unknown>) => staff(slug, adam.cookie, query, variables);
    expect((await staff(slug, founder.cookie, REMOVE, { id: second.membershipId })).data?.memberRemove.errors).toEqual([]);

    // An admin may not touch a removed owner, nor give anyone the owner role by inviting again.
    expect((await asAdmin(REINVITE, { id: second.membershipId, roleId: roles.specialist })).data?.memberReinvite.errors).toEqual([{ code: "FORBIDDEN", reason: "owner_only", field: null }]);
    const kim = await createLogin(owner, "Kim Park");
    const kimMember = await addMember(owner, tenantId, kim, "operations");
    expect((await asAdmin(REMOVE, { id: kimMember.membershipId })).data?.memberRemove.errors).toEqual([]);
    expect((await asAdmin(REINVITE, { id: kimMember.membershipId, roleId: roles.owner })).data?.memberReinvite.errors).toEqual([{ code: "FORBIDDEN", reason: "owner_only", field: null }]);
    expect((await asAdmin(REINVITE, { id: kimMember.membershipId, roleId: newId() })).data?.memberReinvite.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["roleId"] }]);
    expect((await asAdmin(REINVITE, { id: kimMember.membershipId, roleId: roles.hr })).data?.memberReinvite).toMatchObject({ membership: { status: "INVITED", role: { key: "hr" } }, errors: [] });

    // The owner invites the removed owner again as admin: the owner flag does not come back.
    expect((await staff(slug, founder.cookie, REINVITE, { id: second.membershipId, roleId: roles.admin })).data?.memberReinvite).toMatchObject({
      membership: { status: "INVITED", role: { key: "admin" } },
      errors: [],
    });
    expect(await owner.membership.findUniqueOrThrow({ where: { id: second.membershipId } })).toMatchObject({ isOwner: false, roleId: roles.admin });
    const entry = await owner.auditLog.findFirstOrThrow({ where: { tenantId, action: "member.reinvited", entityId: second.membershipId } });
    expect([entry.before, entry.after]).toEqual([{ roleId: roles.owner, isOwner: true }, { roleId: roles.admin, isOwner: false }]);
  });

  it("show when they last opened the company (#258)", async () => {
    const { slug, founder } = await company();
    const before = Date.now();
    const seen = await staff(slug, founder.cookie, "{ members { nodes { email lastSeenAt } } }");
    const nodes = seen.data?.members.nodes as { email: string; lastSeenAt: string | null }[];
    expect(new Date(nodes.find((node) => node.email === founder.email)?.lastSeenAt ?? 0).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it("are listed with their roles and events, and the roles with their permissions", async () => {
    const { slug, founder, roles } = await company();
    const membership = (await invite(slug, founder, { email: uniqueEmail("ivy"), roleId: roles.hr })).membership!;
    const members = (await staff(slug, founder.cookie, MEMBERS)).data?.members;
    expect(members.totalCount).toBe(2);
    expect(members.nodes[1]).toMatchObject({ id: membership.id, status: "INVITED", allowedEvents: ["reinvited", "invitation_revoked"], role: { key: "hr" }, locations: [] });
    // The last day of the invitation is that of its timer; a member who joined has none.
    expect(Math.abs(Date.parse(members.nodes[1].invitationExpiresAt) - (Date.now() + INVITATION_DAYS * DAY_MS))).toBeLessThan(60_000);
    expect(members.nodes[0].invitationExpiresAt).toBeNull();
    const list = (await staff(slug, founder.cookie, ROLES)).data?.roles as { key: string; permissions: { permission: string; scope: string }[] }[];
    expect(list.map((role) => role.key)).toEqual(["owner", "admin", "operations", "finance", "hr", "specialist"]);
    expect(list.find((role) => role.key === "specialist")!.permissions).toContainEqual({ permission: "employee.read", scope: "OWN" });
  });
});

describe("a member limited to locations", () => {
  it("sees only the employees who can work there", async () => {
    const { slug, founder, id: tenantId } = await company();
    const main = await owner.location.findFirstOrThrow({ where: { tenantId } });
    const south = await owner.location.create({ data: { id: newId(), tenantId, name: "South", timeZone: "America/Chicago", businessHours: {} } });
    const hana = await createLogin(owner, "Hana HR");
    await addMember(owner, tenantId, hana, "hr", { locationIds: [main.id] });
    const sid = await createLogin(owner, "Sid South");
    const southMember = await addMember(owner, tenantId, sid, "specialist", { locationIds: [south.id] });
    const free = (await staff(slug, founder.cookie, EMPLOYEE_SAVE, { input: { fullName: "Free Worker" } })).data!.employeeSave.employee as { id: string };

    const seen = (await staff(slug, hana.cookie, EMPLOYEES)).data?.employees.nodes.map((node: { fullName: string }) => node.fullName).sort();
    // The owner works everywhere, Hana at Main, the free worker has no login; Sid only at South.
    expect(seen).toEqual(["Free Worker", "Hana HR", "Olivia Owner"]);
    expect((await staff(slug, founder.cookie, EMPLOYEES, { locationId: south.id })).data?.employees.totalCount).toBe(3);
    // A record outside the range is "not found".
    expect((await staff(slug, hana.cookie, EMPLOYEE_SAVE, { id: southMember.employeeId, input: { fullName: "Changed" } })).data?.employeeSave).toEqual({
      employee: null,
      errors: [{ code: "NOT_FOUND", reason: null, field: ["id"] }],
    });
    expect((await staff(slug, hana.cookie, EMPLOYEE_SAVE, { id: free.id, input: { fullName: "Free Worker 2" } })).data?.employeeSave.errors).toEqual([]);
  });

  it("cannot give anyone, themselves included, every location or a location of others", async () => {
    const { slug, id: tenantId, roles } = await company();
    const main = await owner.location.findFirstOrThrow({ where: { tenantId } });
    const south = await owner.location.create({ data: { id: newId(), tenantId, name: "South", timeZone: "America/Chicago", businessHours: {} } });
    const ada = await createLogin(owner, "Ada Admin");
    const { membershipId } = await addMember(owner, tenantId, ada, "admin", { locationIds: [main.id] });
    const asAda = (query: string, variables: Record<string, unknown>) => staff(slug, ada.cookie, query, variables);

    const everywhere = await asAda(ROLE_SET, { id: membershipId, roleId: roles.admin, locationIds: [] });
    expect(everywhere.data?.memberRoleSet.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["locationIds"] }]);
    const withoutList = await asAda(ROLE_SET, { id: membershipId, roleId: roles.admin });
    expect(withoutList.data?.memberRoleSet.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["locationIds"] }]);
    const other = await asAda(ROLE_SET, { id: membershipId, roleId: roles.admin, locationIds: [main.id, south.id] });
    expect(other.data?.memberRoleSet.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["locationIds"] }]);
    expect((await asAda(INVITE, { email: uniqueEmail("new"), roleId: roles.operations })).data?.memberInvite.errors).toEqual([{ code: "VALIDATION", reason: "required", field: ["locationIds"] }]);
    expect((await owner.membershipLocation.findMany({ where: { membershipId } })).map((row) => row.locationId)).toEqual([main.id]);

    // Inside their own locations the admin works as before.
    expect((await asAda(INVITE, { email: uniqueEmail("main"), roleId: roles.operations, locationIds: [main.id] })).data?.memberInvite.errors).toEqual([]);
  });

  it("cannot reach a member or employee of other locations through a hand-over or an invitation either", async () => {
    const { slug, id: tenantId, roles } = await company();
    const main = await owner.location.findFirstOrThrow({ where: { tenantId } });
    const south = await owner.location.create({ data: { id: newId(), tenantId, name: "South", timeZone: "America/Chicago", businessHours: {} } });
    const ada = await createLogin(owner, "Ada Admin");
    await addMember(owner, tenantId, ada, "admin", { locationIds: [main.id] });
    const mia = await createLogin(owner, "Mia Main");
    const { membershipId: miaId } = await addMember(owner, tenantId, mia, "specialist", { locationIds: [main.id] });
    const sid = await createLogin(owner, "Sid South");
    const { membershipId: sidId, employeeId: sidEmployee } = await addMember(owner, tenantId, sid, "specialist", { locationIds: [south.id] });
    const asAda = (query: string, variables: Record<string, unknown>) => staff(slug, ada.cookie, query, variables);

    // The open work of Mia cannot go to Sid of South.
    expect((await asAda(REMOVE, { id: miaId, reassignToId: sidId })).data?.memberRemove.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["reassignToId"] }]);
    expect((await owner.membership.findUniqueOrThrow({ where: { id: miaId } })).status).toBe("active");

    // A removed member of South is not invited again by Ada, and keeps their locations.
    await owner.membership.update({ where: { id: sidId }, data: { status: "removed" } });
    const again = await asAda(INVITE, { email: sid.email, roleId: roles.operations, locationIds: [main.id] });
    expect(again.data?.memberInvite.errors).toEqual([{ code: "CONFLICT", reason: "already_member", field: ["email"] }]);
    expect((await owner.membershipLocation.findMany({ where: { membershipId: sidId } })).map((row) => row.locationId)).toEqual([south.id]);

    // The employee of Sid is not linked to a new login by Ada.
    const linked = await asAda(INVITE, { email: uniqueEmail("new"), roleId: roles.operations, locationIds: [main.id], employeeId: sidEmployee });
    expect(linked.data?.memberInvite.errors).toEqual([{ code: "VALIDATION", reason: "invalid", field: ["employeeId"] }]);
  });

  it("cannot change, suspend or remove a member of other locations (#56)", async () => {
    const { slug, id: tenantId, roles } = await company();
    const main = await owner.location.findFirstOrThrow({ where: { tenantId } });
    const south = await owner.location.create({ data: { id: newId(), tenantId, name: "South", timeZone: "America/Chicago", businessHours: {} } });
    const ada = await createLogin(owner, "Ada Admin");
    await addMember(owner, tenantId, ada, "admin", { locationIds: [main.id] });
    const sid = await createLogin(owner, "Sid South");
    const { membershipId: southId } = await addMember(owner, tenantId, sid, "specialist", { locationIds: [south.id] });
    const eve = await createLogin(owner, "Eve Everywhere");
    const { membershipId: everywhereId } = await addMember(owner, tenantId, eve, "specialist");
    const mia = await createLogin(owner, "Mia Main");
    const { membershipId: mainId } = await addMember(owner, tenantId, mia, "specialist", { locationIds: [main.id] });
    const asAda = (query: string, variables: Record<string, unknown>) => staff(slug, ada.cookie, query, variables);
    const notFound = [{ code: "NOT_FOUND", reason: null, field: ["id"] }];

    for (const id of [southId, everywhereId]) {
      expect((await asAda(ROLE_SET, { id, roleId: roles.operations, locationIds: [main.id] })).data?.memberRoleSet.errors).toEqual(notFound);
      expect((await asAda(SUSPEND, { id })).data?.memberSuspend.errors).toEqual(notFound);
      expect((await asAda(REMOVE, { id })).data?.memberRemove.errors).toEqual(notFound);
    }
    const untouched = await owner.membership.findMany({ where: { id: { in: [southId, everywhereId] } }, include: { locations: true } });
    expect(untouched.map((row) => [row.status, row.allLocations, row.locations.map((entry) => entry.locationId)])).toEqual(
      expect.arrayContaining([
        ["active", false, [south.id]],
        ["active", true, []],
      ]),
    );

    // Inviting again, withdrawing an invitation and restoring go through the same check.
    await owner.membership.update({ where: { id: southId }, data: { status: "invited" } });
    expect((await asAda(REINVITE, { id: southId, roleId: roles.operations })).data?.memberReinvite.errors).toEqual(notFound);
    expect((await asAda(REVOKE, { id: southId })).data?.memberInvitationRevoke.errors).toEqual(notFound);
    await owner.membership.update({ where: { id: southId }, data: { status: "suspended" } });
    expect((await asAda(RESTORE, { id: southId })).data?.memberRestore.errors).toEqual(notFound);
    expect((await owner.membership.findUniqueOrThrow({ where: { id: southId } })).status).toBe("suspended");

    // A member of their own location they still change.
    expect((await asAda(SUSPEND, { id: mainId })).data?.memberSuspend.errors).toEqual([]);
  });
});

describe("the range of a member limited to locations (#128)", () => {
  /** A company with Main and South, Ada as admin of Main, and members at Main, South, both, and everywhere. */
  async function locations() {
    const base = await company();
    const { id: tenantId } = base;
    const main = await owner.location.findFirstOrThrow({ where: { tenantId } });
    const south = await owner.location.create({ data: { id: newId(), tenantId, name: "South", timeZone: "America/Chicago", businessHours: {} } });
    const ada = await createLogin(owner, "Ada Admin");
    const adaMember = await addMember(owner, tenantId, ada, "admin", { locationIds: [main.id] });
    const mia = await addMember(owner, tenantId, await createLogin(owner, "Mia Main"), "specialist", { locationIds: [main.id] });
    const sid = await addMember(owner, tenantId, await createLogin(owner, "Sid South"), "specialist", { locationIds: [south.id] });
    const mo = await addMember(owner, tenantId, await createLogin(owner, "Mo Both"), "specialist", { locationIds: [main.id, south.id] });
    const asAda = (query: string, variables: Record<string, unknown> = {}) => staff(base.slug, ada.cookie, query, variables);
    return { ...base, main, south, ada, adaMember, mia, sid, mo, asAda };
  }

  /** A custom role with these permissions and scopes. */
  async function customRole(tenantId: string, key: string, permissions: [string, string][]) {
    const id = newId();
    await owner.role.create({ data: { id, tenantId, key, name: key } });
    await owner.rolePermission.createMany({ data: permissions.map(([permission, scope]) => ({ id: newId(), tenantId, roleId: id, permission, scope })) });
    return id;
  }

  const notFound = [{ code: "NOT_FOUND", reason: null, field: ["id"] }];

  it("lists only members who share a location, and offers only the actions the server allows", async () => {
    const { asAda, founderMembershipId, adaMember, mia, sid, mo } = await locations();
    const nodes = (await asAda(MEMBERS)).data?.members.nodes as { id: string; allowedEvents: string[] }[];
    const events = Object.fromEntries(nodes.map((node) => [node.id, node.allowedEvents]));
    expect(Object.keys(events).sort()).toEqual([founderMembershipId, adaMember.membershipId, mia.membershipId, mo.membershipId].sort());
    expect(events[sid.membershipId]).toBeUndefined();
    expect(events[mia.membershipId]).toEqual(["access_suspended", "member_removed"]);
    // The owner, and Mo who also works at South, are out of Ada's reach: nothing is offered.
    expect(events[founderMembershipId]).toEqual([]);
    expect(events[mo.membershipId]).toEqual([]);
  });

  it("changes a member only when all of the member's locations are among the caller's, also through employeeSave", async () => {
    const { asAda, roles, main, mia, mo } = await locations();
    expect((await asAda(ROLE_SET, { id: mo.membershipId, roleId: roles.operations, locationIds: [main.id] })).data?.memberRoleSet.errors).toEqual(notFound);
    expect((await asAda(EMPLOYEE_SAVE, { id: mo.employeeId, input: { fullName: "Changed" } })).data?.employeeSave.errors).toEqual([{ code: "NOT_FOUND", reason: null, field: ["id"] }]);
    expect((await asAda(SUSPEND, { id: mo.membershipId })).data?.memberSuspend.errors).toEqual(notFound);
    await owner.membership.update({ where: { id: mo.membershipId }, data: { status: "suspended" } });
    expect((await asAda(RESTORE, { id: mo.membershipId })).data?.memberRestore.errors).toEqual(notFound);
    await owner.membership.update({ where: { id: mo.membershipId }, data: { status: "invited" } });
    expect((await asAda(REINVITE, { id: mo.membershipId, roleId: roles.specialist })).data?.memberReinvite.errors).toEqual(notFound);
    expect((await asAda(REVOKE, { id: mo.membershipId })).data?.memberInvitationRevoke.errors).toEqual(notFound);
    expect((await owner.membership.findUniqueOrThrow({ where: { id: mo.membershipId } })).status).toBe("invited");

    // A member of Main only is Ada's to change: the case that works today.
    expect((await asAda(ROLE_SET, { id: mia.membershipId, roleId: roles.operations, locationIds: [main.id] })).data?.memberRoleSet.errors).toEqual([]);
    expect((await asAda(EMPLOYEE_SAVE, { id: mia.employeeId, input: { fullName: "Mia Main 2" } })).data?.employeeSave.errors).toEqual([]);
  });

  it("restores, invites again and withdraws within the range, and refuses out of it", async () => {
    const { asAda, roles, mia, sid } = await locations();
    await owner.membership.update({ where: { id: mia.membershipId }, data: { status: "suspended" } });
    expect((await asAda(RESTORE, { id: mia.membershipId })).data?.memberRestore.errors).toEqual([]);
    await owner.membership.update({ where: { id: sid.membershipId }, data: { status: "invited" } });
    expect((await asAda(REVOKE, { id: sid.membershipId })).data?.memberInvitationRevoke.errors).toEqual(notFound);
    await owner.membership.update({ where: { id: mia.membershipId }, data: { status: "invited" } });
    expect((await asAda(REINVITE, { id: mia.membershipId, roleId: roles.specialist })).data?.memberReinvite.errors).toEqual([]);
    expect((await asAda(REVOKE, { id: mia.membershipId })).data?.memberInvitationRevoke.errors).toEqual([]);
  });

  it("keeps a member.manage range of own to the person themselves", async () => {
    const { slug, id: tenantId, mia } = await locations();
    await customRole(tenantId, "self-manager", [["member.manage", "own"], ["member.read", "all"]]);
    const carl = await createLogin(owner, "Carl Custom");
    await addMember(owner, tenantId, carl, "self-manager");
    expect((await staff(slug, carl.cookie, SUSPEND, { id: mia.membershipId })).data?.memberSuspend.errors).toEqual(notFound);
    expect((await owner.membership.findUniqueOrThrow({ where: { id: mia.membershipId } })).status).toBe("active");
  });

  it("lets a person limited to locations give only roles within their own rights", async () => {
    const { slug, id: tenantId, roles, main, asAda, mia } = await locations();
    // Escalation: member.manage at Main only cannot make anyone, themselves included, an admin.
    await customRole(tenantId, "main-manager", [["member.manage", "all"], ["member.read", "all"]]);
    const max = await createLogin(owner, "Max Manager");
    const { membershipId: maxId } = await addMember(owner, tenantId, max, "main-manager", { locationIds: [main.id] });
    const beyond = [{ code: "FORBIDDEN", reason: "role_beyond_rights", field: ["roleId"] }];
    expect((await staff(slug, max.cookie, ROLE_SET, { id: maxId, roleId: roles.admin, locationIds: [main.id] })).data?.memberRoleSet.errors).toEqual(beyond);
    expect((await staff(slug, max.cookie, INVITE, { email: uniqueEmail("esc"), roleId: roles.admin, locationIds: [main.id] })).data?.memberInvite.errors).toEqual(beyond);
    expect((await owner.membership.findUniqueOrThrow({ where: { id: maxId } })).roleId).not.toBe(roles.admin);

    // An admin of Main gives Operations at Main, as today.
    expect((await asAda(INVITE, { email: uniqueEmail("ops"), roleId: roles.operations, locationIds: [main.id] })).data?.memberInvite.errors).toEqual([]);
    expect((await asAda(ROLE_SET, { id: mia.membershipId, roleId: roles.operations, locationIds: [main.id] })).data?.memberRoleSet.errors).toEqual([]);
  });
});
