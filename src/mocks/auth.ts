import { DEMO_ROLES, demoFirstPage, isDemoRole, type DemoRole } from "@/app/demo/paths";
import { TERMS_VERSION } from "@/app/terms/version";
import { CURRENCIES, COUNTRIES, INDUSTRIES, slugProblem } from "@/modules/company/lists";
import { contactProblems } from "@/modules/company/contact";
import { addressProblems, cleanAddress, type AddressValues } from "@/modules/company/first-address";
import {
  FULL_NAME_MAX_LENGTH,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  RESET_LINK_HOURS,
  SIGN_IN_ATTEMPTS,
  SIGN_IN_WINDOW_MINUTES,
  VERIFY_LINK_HOURS,
} from "@/modules/identity/rules";
import { INVITATION_DAYS } from "@/modules/team/rules";
import { signUpCode } from "@/platform/config";
import { newId } from "@/platform/ids";
import { safeReturnTo } from "@/platform/pages/return-to";
import { accepted, deviceOf, fieldProblem, invalid, tooManyAttempts, type AuthAnswer, type FieldError } from "@/modules/identity/answers";
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/platform/time/units";
import { t } from "@/ui/messages";
export type { AuthAnswer, FieldError };
import { DEMO_LOGINS, DEMO_TENANT, MOCK_ACCOUNT, MOCK_NOW, TENANTS, type MockTenant } from "./fixtures";
import type { RoleName } from "./roles";

// Sign-in of the mock: logins, sessions, links by email and a mailbox, in memory until a restart.
// It follows the answers of docs/milestones/mvp/backend.md#mvp-b3-sign-up-and-sign-in, so the pages of MVP-F2 can be
// built before the server. It stores passwords as typed: it is a mock and never runs in a production build.

/** Name of the cookie that holds the id of the mock session. */
export const MOCK_SESSION_COOKIE = "mock_session";

/** Password of the example login dana@alpha.example. The mock sign-in page shows it. */
export const MOCK_PASSWORD = "alpha-example-password";

/** Emails that anyone can cause to one address within an hour, as ADDRESS_EMAILS_PER_HOUR of the server. */
const ADDRESS_EMAILS_PER_HOUR = 3;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface MockLogin {
  id: string;
  email: string;
  fullName: string;
  password: string;
  verified: boolean;
  /** A new email that waits for its link. The old one stays valid until then. */
  pendingEmail: string | null;
  memberships: { tenantId: string; role: RoleName }[];
  /** A demo login of PILOT-B11: no password, no sign-in, and the demo company as its only company. */
  isDemo: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface MockAuthSession {
  id: string;
  loginId: string;
  device: string;
  lastSeenAt: string;
  /** The role in alpha chosen on /mock/sign-in, in place of the role of the membership. */
  alphaRole: RoleName | null;
  /** The locations of alpha the member is limited to, chosen on /mock/sign-in; null for every location (#182). */
  alphaLocationIds: string[] | null;
  /** When a demo session ends, in milliseconds since 1970; null for the session of a real login, which has no fixed end. */
  expiresAt: number | null;
}

type LinkKind = "verify" | "reset" | "email";

interface MockLink {
  kind: LinkKind;
  loginId: string;
  expiresAt: number;
  used: boolean;
  /** A link of a sign-up: the password and name of that sign-up. Its button asks for the password and sets both. */
  password?: string;
  fullName?: string;
}

export type MailKind = "verify-email" | "already-registered" | "reset-password" | "password-changed" | "email-changed" | "invitation";

/** An invitation link of MVP-B4: for one email and one membership of a company. */
export interface MockInvitation {
  tenantId: string;
  membershipId: string;
  email: string;
  expiresAt: number;
  used: boolean;
}

/** An email the mock "sent". /mock/mailbox shows them. */
export interface MockMail {
  id: string;
  to: string;
  kind: MailKind;
  /** The page the link of the email opens, or null for a message without a link. */
  link: string | null;
  sentAt: string;
}

interface AuthState {
  logins: Map<string, MockLogin>;
  sessions: Map<string, MockAuthSession>;
  links: Map<string, MockLink>;
  mailbox: MockMail[];
  /** Times of wrong sign-ins per email. */
  failures: Map<string, number[]>;
  /** Companies made with workspaceCreate. */
  tenants: MockTenant[];
  /** Invitation links by token. */
  invitations: Map<string, MockInvitation>;
}

const holder = globalThis as typeof globalThis & { __prorabMockAuth?: AuthState };

function initialState(): AuthState {
  const dana: MockLogin = {
    ...MOCK_ACCOUNT,
    password: MOCK_PASSWORD,
    verified: true,
    pendingEmail: null,
    memberships: TENANTS.filter((tenant) => !tenant.isDemo).map((tenant) => ({ tenantId: tenant.id, role: "Owner" })),
    isDemo: false,
    version: 1,
    createdAt: MOCK_NOW,
    updatedAt: MOCK_NOW,
  };
  const demo = DEMO_ROLES.map((role): MockLogin => {
    const { id, fullName, email, role: roleName } = DEMO_LOGINS[role];
    return { id, fullName, email, password: "", verified: true, pendingEmail: null, memberships: [{ tenantId: DEMO_TENANT.id, role: roleName }], isDemo: true, version: 1, createdAt: MOCK_NOW, updatedAt: MOCK_NOW };
  });
  return { logins: new Map([dana, ...demo].map((login) => [login.id, login])), sessions: new Map(), links: new Map(), mailbox: [], failures: new Map(), tenants: [], invitations: new Map() };
}

/** The state on globalThis, where route handlers and pages find the same one. */
export function authState(): AuthState {
  holder.__prorabMockAuth ??= initialState();
  return holder.__prorabMockAuth;
}

/** Brings back the example login. Tests call it between cases. */
export function resetMockAuth(): void {
  holder.__prorabMockAuth = undefined;
}

/** Every company of the mock: those of the fixtures and those made since the start. */
export function mockTenants(): MockTenant[] {
  return [...TENANTS, ...authState().tenants];
}

const normal = (email: string) => email.trim().toLowerCase();
const nowIso = () => new Date().toISOString();

export function loginByEmail(email: string): MockLogin | undefined {
  return [...authState().logins.values()].find((login) => login.email === normal(email));
}

/** The session of a cookie. A demo session past its end is removed and counts as none. */
export function sessionById(id: string | null | undefined): MockAuthSession | null {
  const session = (id && authState().sessions.get(id)) || null;
  if (session?.expiresAt != null && session.expiresAt <= Date.now()) {
    authState().sessions.delete(session.id);
    return null;
  }
  return session;
}

export { deviceOf };

export function startSession(loginId: string, device: string, alphaRole: RoleName | null = null, alphaLocationIds: string[] | null = null): MockAuthSession {
  const session: MockAuthSession = { id: newId(), loginId, device, lastSeenAt: nowIso(), alphaRole, alphaLocationIds, expiresAt: null };
  authState().sessions.set(session.id, session);
  return session;
}

function endSessions(loginId: string, keep: string | null = null) {
  for (const [id, session] of authState().sessions) if (session.loginId === loginId && id !== keep) authState().sessions.delete(id);
}

const LINK_PAGES: Record<LinkKind, string> = { verify: "/account/verify", email: "/account/verify", reset: "/account/reset" };
const LINK_HOURS: Record<LinkKind, number> = { verify: VERIFY_LINK_HOURS, email: VERIFY_LINK_HOURS, reset: RESET_LINK_HOURS };

/** Emails that anyone can cause: one with a link, or "already registered". */
const limited = (mail: { kind: MailKind; link: unknown }) => Boolean(mail.link) || mail.kind === "already-registered";

/** "Sends" an email. Emails that anyone can cause stay within ADDRESS_EMAILS_PER_HOUR per address; a new link ends the older ones of its kind. */
function send(to: string, kind: MailKind, link: { kind: LinkKind; loginId: string; password?: string; fullName?: string } | null = null, next: string | null = null): void {
  const state = authState();
  const now = Date.now();
  if (limited({ kind, link })) {
    const recent = state.mailbox.filter((mail) => mail.to === to && limited(mail) && now - Date.parse(mail.sentAt) < HOUR_MS).length;
    if (recent >= ADDRESS_EMAILS_PER_HOUR) return;
  }
  if (link) {
    for (const old of state.links.values()) if (old.loginId === link.loginId && old.kind === link.kind) old.used = true;
  }
  let href: string | null = null;
  if (link) {
    const token = `${newId()}${newId()}`.replaceAll("-", "");
    state.links.set(token, { ...link, expiresAt: now + LINK_HOURS[link.kind] * HOUR_MS, used: false });
    // The link of a sign-up leads back to the page the person came from, as in the worker (#169).
    href = `${LINK_PAGES[link.kind]}/${token}${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  }
  state.mailbox.unshift({ id: newId(), to, kind, link: href, sentAt: new Date(now).toISOString() });
}

/** A link that still works, with the login it belongs to, without taking it. */
function openLink(token: string, kinds: LinkKind[]): { link: MockLink; login: MockLogin } | null {
  const link = authState().links.get(token);
  const login = link && authState().logins.get(link.loginId);
  if (!link || !login || link.used || !kinds.includes(link.kind) || link.expiresAt < Date.now()) return null;
  return { link, login };
}

/** Takes a link: the login it belongs to, once, before it expires. */
function takeLink(token: string, kinds: LinkKind[]): { link: MockLink; login: MockLogin } | null {
  const open = openLink(token, kinds);
  if (open) open.link.used = true;
  return open;
}

/** True if the link of "Confirm your email" belongs to a sign-up, so its button asks for the password of that sign-up. */
export function mockVerifyLinkAsksPassword(token: string): boolean {
  return openLink(token, ["verify"])?.link.password !== undefined;
}

/**
 * "Sends" an invitation: a new link for the membership, and the older ones of the same membership stop working.
 * As in MVP-B4, the link works INVITATION_DAYS days.
 */
export function mockSendInvitation(invitation: Omit<MockInvitation, "expiresAt" | "used">): void {
  const state = authState();
  for (const old of state.invitations.values()) if (old.membershipId === invitation.membershipId) old.used = true;
  const token = `${newId()}${newId()}`.replaceAll("-", "");
  state.invitations.set(token, { ...invitation, expiresAt: Date.now() + INVITATION_DAYS * DAY_MS, used: false });
  state.mailbox.unshift({ id: newId(), to: invitation.email, kind: "invitation", link: `/account/invite/${token}`, sentAt: nowIso() });
}

/** Ends every link of a membership, as withdrawing the invitation does. */
export function mockEndInvitations(membershipId: string): void {
  for (const invitation of authState().invitations.values()) if (invitation.membershipId === membershipId) invitation.used = true;
}

/** The open invitation of a link, or null. */
export function mockOpenInvitation(token: string): MockInvitation | null {
  const invitation = authState().invitations.get(token);
  return invitation && !invitation.used && invitation.expiresAt > Date.now() ? invitation : null;
}

// ----- REST answers of /auth, as in docs/api/openapi.yaml -----

function passwordErrors(password: unknown, field = "password"): FieldError[] {
  if (typeof password !== "string" || password.length === 0) return [fieldProblem(field, "required")];
  if (password.length < PASSWORD_MIN_LENGTH) return [fieldProblem(field, "password_short")];
  if (password.length > PASSWORD_MAX_LENGTH) return [fieldProblem(field, "too_long")];
  return [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function mockSignUp(body: Record<string, unknown>, device = "Browser"): AuthAnswer {
  const email = normal(text(body.email));
  const fullName = text(body.full_name);
  const errors: FieldError[] = [];
  if (!fullName) errors.push(fieldProblem("full_name", "required"));
  else if (fullName.length > FULL_NAME_MAX_LENGTH) errors.push(fieldProblem("full_name", "too_long"));
  if (!EMAIL_PATTERN.test(email)) errors.push(fieldProblem("email", email ? "invalid" : "required"));
  errors.push(...passwordErrors(body.password));
  if (body.terms_version !== TERMS_VERSION) errors.push(fieldProblem("terms_version", "terms_old"));
  if (errors.length > 0) return invalid(t("authApi.signUpErrors"), errors);

  const known = loginByEmail(email);
  const next = safeReturnTo(typeof body.next === "string" ? body.next : null);
  // The link of an invitation proves its email: the login is confirmed and signed in at once, as in MVP-B4.
  const invited = typeof body.invitation_token === "string" && mockOpenInvitation(body.invitation_token)?.email === email;
  if (invited && !known?.verified) {
    const now = nowIso();
    const login: MockLogin = known
      ? Object.assign(known, { fullName, password: body.password as string, verified: true, updatedAt: now, version: known.version + 1 })
      : { id: newId(), email, fullName, password: body.password as string, verified: true, pendingEmail: null, memberships: [], isDemo: false, version: 1, createdAt: now, updatedAt: now };
    authState().logins.set(login.id, login);
    return { status: 201, body: { status: "signed_in" }, session: startSession(login.id, device) };
  }
  if (known?.verified) {
    // Answers like a new login; the owner of the email learns that they already have one.
    send(email, "already-registered");
  } else if (known) {
    // A login that was never confirmed keeps its password. The new link holds the new name and password, and its
    // button asks for that password, so nobody can set a password with the click of another person.
    send(email, "verify-email", { kind: "verify", loginId: known.id, password: body.password as string, fullName }, next);
  } else {
    const now = nowIso();
    const login: MockLogin = { id: newId(), email, fullName, password: body.password as string, verified: false, pendingEmail: null, memberships: [], isDemo: false, version: 1, createdAt: now, updatedAt: now };
    authState().logins.set(login.id, login);
    send(email, "verify-email", { kind: "verify", loginId: login.id, password: login.password, fullName }, next);
  }
  return { status: 201, body: { status: "email_unverified" } };
}

export function mockSignIn(body: Record<string, unknown>, device: string): AuthAnswer {
  const email = normal(text(body.email));
  const now = Date.now();
  const windowMs = SIGN_IN_WINDOW_MINUTES * MINUTE_MS;
  const failures = (authState().failures.get(email) ?? []).filter((time) => now - time < windowMs);
  if (failures.length >= SIGN_IN_ATTEMPTS) {
    return tooManyAttempts(Math.ceil((failures[0] + windowMs - now) / 1000));
  }
  const login = loginByEmail(email);
  // A demo login has no password: it opens only through /auth/demo.
  if (!login || login.isDemo || login.password !== body.password) {
    authState().failures.set(email, [...failures, now]);
    // The same answer for an unknown email and a wrong password, and never a word about confirmation.
    return invalid(t("authApi.wrongSignIn"), [], "wrong_sign_in");
  }
  authState().failures.delete(email);
  if (!login.verified) return { status: 200, body: { status: "email_unverified" } };
  return { status: 200, body: { status: "signed_in" }, session: startSession(login.id, device) };
}

export function mockVerifyEmail(body: Record<string, unknown>, device: string): AuthAnswer {
  const token = text(body.token);
  const pending = openLink(token, ["verify"])?.link.password;
  if (pending !== undefined) {
    if (typeof body.password !== "string" || !body.password) return invalid(t("authApi.passwordNeeded"), [fieldProblem("password", "required")]);
    if (body.password !== pending) return invalid(t("authApi.passwordWrong"), [fieldProblem("password", "wrong_password")]);
  }
  const taken = takeLink(token, ["verify", "email"]);
  if (!taken) return invalid(t("authApi.linkInvalid"), [], "link_invalid");
  const { link, login } = taken;
  if (link.kind === "email" && login.pendingEmail) {
    send(login.email, "email-changed");
    login.email = login.pendingEmail;
    login.pendingEmail = null;
  }
  if (link.password !== undefined && !login.verified) Object.assign(login, { password: link.password, fullName: link.fullName ?? login.fullName });
  Object.assign(login, { verified: true, updatedAt: nowIso(), version: login.version + 1 });
  return { status: 200, body: { status: "signed_in" }, session: startSession(login.id, device) };
}

export function mockResendVerification(body: Record<string, unknown>): AuthAnswer {
  const login = loginByEmail(text(body.email));
  // The new link asks for the password that sign-in already knows for this login.
  if (login && !login.verified) send(login.email, "verify-email", { kind: "verify", loginId: login.id, password: login.password, fullName: login.fullName });
  return accepted();
}

export function mockForgotPassword(body: Record<string, unknown>): AuthAnswer {
  const login = loginByEmail(text(body.email));
  // A demo login gets no email: its address is invented.
  if (login && !login.isDemo) send(login.email, "reset-password", { kind: "reset", loginId: login.id });
  return accepted();
}

export function mockResetPassword(body: Record<string, unknown>, device: string): AuthAnswer {
  const errors = passwordErrors(body.password);
  if (errors.length > 0) return invalid(t("authApi.passwordErrors"), errors);
  const taken = takeLink(text(body.token), ["reset"]);
  if (!taken) return invalid(t("authApi.linkInvalid"), [], "link_invalid");
  const { login } = taken;
  // A reset ends all sessions; the person is signed in again on this device only.
  endSessions(login.id);
  Object.assign(login, { password: body.password as string, verified: true, updatedAt: nowIso(), version: login.version + 1 });
  send(login.email, "password-changed");
  return { status: 200, body: { status: "signed_in" }, session: startSession(login.id, device) };
}

// ----- The demo of PILOT-B11 -----

/** Header of a request to the mock that answers as if DEMO_ENABLED were false. Tests set it. */
export const MOCK_DEMO_OFF_HEADER = "x-mock-demo-off";

/** A demo session lasts this long from its start, as on the server (PILOT-B11). Use does not extend it. */
export const DEMO_SESSION_HOURS = 4;

/**
 * POST /auth/demo: signs the visitor in as the demo login of the role, and answers with the first page of the role.
 * A session of a real login answers 409 `signed_in`, because nobody is signed out without a question. A demo session
 * in the browser is replaced. The route answers 404 itself while the demo is switched off.
 */
export function mockStartDemo(body: Record<string, unknown>, request: { device: string; sessionId: string | null }): AuthAnswer {
  const role = body.role;
  if (!isDemoRole(role)) return invalid(t("demo.start.api.role"), [fieldProblem("role", "invalid")]);
  const current = sessionById(request.sessionId);
  if (current) {
    if (!authState().logins.get(current.loginId)?.isDemo) return { status: 409, code: "CONFLICT", reason: "signed_in", title: t("demo.start.api.signedIn") };
    authState().sessions.delete(current.id);
  }
  const session = startSession(DEMO_LOGINS[role satisfies DemoRole].id, request.device);
  session.expiresAt = Date.now() + DEMO_SESSION_HOURS * HOUR_MS;
  return { status: 200, body: { url: demoFirstPage(role), expires_at: new Date(session.expiresAt).toISOString() }, session };
}

export function mockSignOut(sessionId: string | null | undefined): AuthAnswer {
  if (sessionId) authState().sessions.delete(sessionId);
  return { status: 204 };
}

// ----- Account operations, for the account schema of the mock -----

export interface AccountError {
  code: string;
  reason: string | null;
  message: string;
  field: string[] | null;
}

type AccountResult = { errors: AccountError[] };

const fieldError = (field: string[], reason: string, message: string): AccountResult => ({ errors: [{ code: "VALIDATION", reason, message, field }] });

function touch(login: MockLogin) {
  Object.assign(login, { updatedAt: nowIso(), version: login.version + 1 });
}

export function saveName(login: MockLogin, fullName: string): AccountResult {
  const name = fullName.trim();
  if (!name) return fieldError(["fullName"], "required", t("authApi.nameRequired"));
  if (name.length > FULL_NAME_MAX_LENGTH) return fieldError(["fullName"], "too_long", t("authApi.nameTooLong"));
  if (name !== login.fullName) {
    login.fullName = name;
    touch(login);
  }
  return { errors: [] };
}

export function changePassword(login: MockLogin, sessionId: string, current: string | null, next: string): AccountResult {
  if (current !== login.password) return fieldError(["current"], "invalid", t("authApi.currentPasswordWrong"));
  const errors = passwordErrors(next, "new");
  if (errors.length > 0) return fieldError(["new"], errors[0].reason, t("authApi.newPasswordNotAllowed"));
  login.password = next;
  touch(login);
  // Changing the password ends all other sessions.
  endSessions(login.id, sessionId);
  send(login.email, "password-changed");
  return { errors: [] };
}

export function changeEmail(login: MockLogin, newEmail: string, current: string | null): AccountResult {
  const email = normal(newEmail);
  if (!EMAIL_PATTERN.test(email)) return fieldError(["newEmail"], email ? "invalid" : "required", t("authApi.emailInvalid"));
  if (current !== login.password) return fieldError(["current"], "invalid", t("authApi.currentPasswordWrong"));
  if (email === login.email) return fieldError(["newEmail"], "same_email", t("authApi.sameEmail"));
  const other = loginByEmail(email);
  if (other) {
    // The answer does not tell that the address has a login; its owner is told instead.
    send(email, "already-registered");
  } else {
    login.pendingEmail = email;
    touch(login);
    send(email, "verify-email", { kind: "email", loginId: login.id });
  }
  return { errors: [] };
}

export function endSession(login: MockLogin, id: string): AccountResult {
  const session = authState().sessions.get(id);
  if (session?.loginId === login.id) authState().sessions.delete(id);
  return { errors: [] };
}

export function endOtherSessions(login: MockLogin, current: string): AccountResult {
  endSessions(login.id, current);
  return { errors: [] };
}

export function slugFree(slug: string): boolean {
  return slugProblem(slug) === null && !mockTenants().some((tenant) => tenant.slug === slug);
}

export interface WorkspaceInput {
  legalName: string;
  slug: string;
  industry: string;
  country: string;
  timeZone: string;
  currency: string;
  acceptedTermsVersion: string;
  invitationCode?: string | null;
  address: AddressValues;
  phone?: string | null;
  email?: string | null;
}

/** True for a time zone that Intl knows, such as America/Chicago or UTC. */
function validTimeZone(zone: string): boolean {
  try {
    return Boolean(zone) && new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
}

/** Makes a company with the login as its owner, as workspaceCreate does. */
export function createWorkspace(login: MockLogin, input: WorkspaceInput): { tenant: MockTenant | null; errors: AccountError[] } {
  const errors: AccountError[] = [];
  const add = (field: string, reason: string, message: string) => errors.push({ code: "VALIDATION", reason, message, field: ["input", field] });
  const legalName = input.legalName.trim();
  if (!legalName) add("legalName", "required", "Enter the company name.");
  else if (legalName.length > FULL_NAME_MAX_LENGTH) add("legalName", "too_long", "The company name is too long.");
  const problem = slugProblem(input.slug);
  if (problem === "reserved" || (!problem && mockTenants().some((tenant) => tenant.slug === input.slug))) add("slug", "taken", "This address is taken.");
  else if (problem) add("slug", problem, "The address is not valid.");
  if (!(INDUSTRIES as readonly string[]).includes(input.industry)) add("industry", "required", "Choose the industry.");
  if (!COUNTRIES.includes(input.country)) add("country", "required", "Choose the country.");
  if (!validTimeZone(input.timeZone)) add("timeZone", "required", "Choose the time zone.");
  if (!(CURRENCIES as readonly string[]).includes(input.currency)) add("currency", "required", "Choose the currency.");
  if (input.acceptedTermsVersion !== TERMS_VERSION) add("acceptedTermsVersion", "terms_old", "The terms have changed. Load the page again.");
  const code = signUpCode();
  if (code && input.invitationCode?.trim() !== code) add("invitationCode", input.invitationCode?.trim() ? "invalid" : "required", "The invitation code is wrong.");
  for (const found of addressProblems(input.address, input.country)) errors.push({ code: "VALIDATION", reason: found.reason, message: found.message, field: ["input", "address", found.part] });
  for (const found of contactProblems({ phone: input.phone ?? "", email: input.email ?? "" })) add(found.part, found.reason, found.message);
  if (errors.length > 0) return { tenant: null, errors };
  const contact = { phone: input.phone?.trim() ?? "", email: input.email?.trim() ?? "" };

  const tenant: MockTenant = {
    id: newId(),
    slug: input.slug,
    legalName,
    industry: input.industry,
    country: input.country,
    status: "ACTIVE",
    isDemo: false,
    timeZone: input.timeZone,
    currency: input.currency,
    locale: "en-US",
    firstAddress: { ...cleanAddress(input.address) },
    contact: contact.phone || contact.email ? contact : null,
  };
  authState().tenants.push(tenant);
  login.memberships.push({ tenantId: tenant.id, role: "Owner" });
  return { tenant, errors: [] };
}
