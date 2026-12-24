import { createHash, timingSafeEqual } from "node:crypto";
import { TERMS_VERSION } from "@/app/terms/version";
import type { CommandScope } from "@/platform/commands";
import type { Transaction } from "@/platform/db";
import { newId } from "@/platform/ids";
import { ROLE_NAMES, roleKey, systemRoles } from "@/platform/permissions/roles";
import { countAttempt, secondsLeft } from "@/platform/rate-limit";
import { asSystem, findCompany } from "@/platform/tenancy";
import { created, MEMBERSHIP, mustTransition } from "@/platform/transitions";
import { signUpCode } from "@/platform/config";
import { addressSaved } from "./address-saved";
import type { BusinessHours } from "./business-hours";
import { COUNTRIES, CURRENCIES, INDUSTRIES, slugProblem } from "./lists";
import { contactProblems, CONTACT_SETTING, type CompanyContact } from "./contact";
import { addressProblems, cleanAddress, type AddressValues } from "./first-address";
import { provisionCompany } from "./provision";
import { HOUR_MS } from "@/platform/time/units";

// workspaceCreate of MVP-B3: a company with its six roles, the owner, their employee and the location "Main" with the
// address given, in one transaction. See docs/milestones/mvp/backend.md#mvp-b3-sign-up-and-sign-in.

/** Name of the first location. The owner renames it in the setup of MVP-F3. */
export const FIRST_LOCATION_NAME = "Main";
/** Longest name of a company. See "Texts" in docs/milestones/README.md#values. */
export const COMPANY_NAME_MAX = 200;
/** The code of PostgreSQL for a broken unique rule, as Prisma reports it. */
const UNIQUE_VIOLATION = "P2002";
/**
 * Attempts of workspaceCreate per login within an hour, wrong ones included. Enough to fix the form a few times; it
 * stops guessing SIGN_UP_CODE and filling the platform with companies.
 */
export const WORKSPACE_ATTEMPTS_PER_LOGIN_HOUR = 10;
const SECONDS_PER_MINUTE = 60;

const OFFICE_DAY = [{ from: "09:00", to: "17:00" }];
/** Hours of the first location: Monday to Friday 09:00 to 17:00. */
export const FIRST_LOCATION_HOURS: BusinessHours = {
  weekly: { mon: OFFICE_DAY, tue: OFFICE_DAY, wed: OFFICE_DAY, thu: OFFICE_DAY, fri: OFFICE_DAY, sat: [], sun: [] },
  exceptions: [],
};

export interface WorkspaceInput {
  legalName: string;
  slug: string;
  industry: string;
  country: string;
  timeZone: string;
  currency: string;
  acceptedTermsVersion: string;
  invitationCode?: string | null;
  /** The address of the first location, asked for at creation (owner's decision on #234) so the first invoice has it. */
  address: AddressValues;
  /** The phone and email of the company for its customers, both optional (#243). */
  phone?: string | null;
  email?: string | null;
}

export interface WorkspaceError {
  code: "VALIDATION" | "RATE_LIMITED";
  reason: string;
  message: string;
  field: string[] | null;
  details: { minutes: number } | null;
}

/** The login that creates the company and becomes its owner. */
export interface Founder {
  userId: string;
  email: string;
  fullName: string;
  ip: string | null;
}

function validTimeZone(zone: string): boolean {
  try {
    return Boolean(zone) && new Intl.DateTimeFormat("en-US", { timeZone: zone }).resolvedOptions().timeZone.length > 0;
  } catch {
    return false;
  }
}

const problem = (field: string | string[], reason: string, message: string): WorkspaceError => ({ code: "VALIDATION", reason, message, field: ["input", ...[field].flat()], details: null });
const slugTaken = () => problem("slug", "taken", "This address is taken.");

/** Compares two codes in a time that does not depend on where they differ, so the time does not reveal the code. */
function sameCode(given: string, code: string): boolean {
  // Hashes have the same length, which timingSafeEqual needs, and hide the length of the code.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(code));
}

/** The checks of the input, without the database. */
export function workspaceProblems(input: WorkspaceInput): WorkspaceError[] {
  const errors: WorkspaceError[] = [];
  const legalName = input.legalName.trim();
  if (!legalName) errors.push(problem("legalName", "required", "Enter the company name."));
  else if (legalName.length > COMPANY_NAME_MAX) errors.push(problem("legalName", "too_long", "The company name is too long."));
  const slug = slugProblem(input.slug);
  if (slug === "reserved") errors.push(slugTaken());
  else if (slug) errors.push(problem("slug", slug, "The address is not valid."));
  if (!(INDUSTRIES as readonly string[]).includes(input.industry)) errors.push(problem("industry", "required", "Choose the industry."));
  if (!COUNTRIES.includes(input.country)) errors.push(problem("country", "required", "Choose the country."));
  if (!validTimeZone(input.timeZone)) errors.push(problem("timeZone", "required", "Choose the time zone."));
  if (!(CURRENCIES as readonly string[]).includes(input.currency)) errors.push(problem("currency", "required", "Choose the currency."));
  if (input.acceptedTermsVersion !== TERMS_VERSION) errors.push(problem("acceptedTermsVersion", "terms_old", "The terms have changed. Load the page again."));
  const code = signUpCode();
  const given = input.invitationCode?.trim() ?? "";
  if (code && !sameCode(given, code)) errors.push(problem("invitationCode", given ? "invalid" : "required", "The invitation code is wrong."));
  for (const found of addressProblems(input.address, input.country)) errors.push(problem(["address", found.part], found.reason, found.message));
  for (const found of contactProblems({ phone: input.phone ?? "", email: input.email ?? "" })) errors.push(problem(found.part, found.reason, found.message));
  return errors;
}

/** The six system roles with their permissions, the owner's membership and employee, the first location and the contact given. */
export async function setUpCompany(scope: CommandScope, founder: Founder, timeZone: string, address: AddressValues, contact: CompanyContact): Promise<void> {
  const { tx, tenantId, now } = scope;
  const table = systemRoles();
  let ownerRoleId = "";
  for (const name of ROLE_NAMES) {
    const roleId = newId();
    if (name === "Owner") ownerRoleId = roleId;
    await tx.role.create({ data: { id: roleId, tenantId, key: roleKey(name), name, isSystem: true, createdAt: now, updatedAt: now } });
    await tx.rolePermission.createMany({
      data: table[name].map((entry) => ({ id: newId(), tenantId, roleId, permission: entry.permission, scope: entry.scope.toLowerCase(), createdAt: now, updatedAt: now })),
    });
  }
  const membershipId = newId();
  await tx.membership.create({
    data: { id: membershipId, tenantId, userId: founder.userId, email: founder.email, roleId: ownerRoleId, status: MEMBERSHIP.initial, isOwner: true, createdAt: now, updatedAt: now },
  });
  await created(scope, { workflow: MEMBERSHIP, id: membershipId });
  await mustTransition(scope, { workflow: MEMBERSHIP, id: membershipId }, "owner_created");
  await tx.employee.create({ data: { id: newId(), tenantId, membershipId, fullName: founder.fullName, createdAt: now, updatedAt: now } });
  const locationId = newId();
  await tx.location.create({
    data: { id: locationId, tenantId, name: FIRST_LOCATION_NAME, address: { ...address }, timeZone, businessHours: FIRST_LOCATION_HOURS, createdAt: now, updatedAt: now },
  });
  await addressSaved(scope, { type: "location", id: locationId });
  if (contact.phone || contact.email) await tx.tenantSetting.create({ data: { id: newId(), tenantId, key: CONTACT_SETTING, value: { ...contact }, createdAt: now, updatedAt: now } });
}

/** Creating a company also stores the acceptance of the terms for this company. */
async function acceptTermsFor(tx: Transaction, founder: Founder, tenantId: string): Promise<void> {
  await tx.termsAcceptance.create({ data: { id: newId(), userId: founder.userId, tenantId, document: "terms", documentVersion: TERMS_VERSION, ip: founder.ip } });
}

/**
 * Creates a company with the login as owner. Two requests for the same address at once give one company and one
 * VALIDATION error on `slug`. Cost: one count of the attempt, one query for the address and one transaction.
 */
export async function createWorkspace(founder: Founder, input: WorkspaceInput, now: Date = new Date()): Promise<{ workspace: { slug: string; name: string } | null; errors: WorkspaceError[] }> {
  const attempts = await asSystem((tx) => countAttempt(tx, `workspace-create:user:${founder.userId}`, HOUR_MS, now));
  if (attempts > WORKSPACE_ATTEMPTS_PER_LOGIN_HOUR) {
    const minutes = Math.ceil(secondsLeft(now, HOUR_MS) / SECONDS_PER_MINUTE);
    return { workspace: null, errors: [{ code: "RATE_LIMITED", reason: "too_many_attempts", message: "Too many attempts.", field: null, details: { minutes } }] };
  }
  const errors = workspaceProblems(input);
  if (errors.length > 0) return { workspace: null, errors };
  if (await findCompany(input.slug)) return { workspace: null, errors: [slugTaken()] };
  const legalName = input.legalName.trim();
  const contact = { phone: input.phone?.trim() ?? "", email: input.email?.trim() ?? "" };
  const id = newId();
  try {
    await provisionCompany(
      { id, slug: input.slug, legalName, industry: input.industry, country: input.country, timeZone: input.timeZone, currency: input.currency },
      { steps: { system: (tx) => acceptTermsFor(tx, founder, id), company: (scope) => setUpCompany(scope, founder, input.timeZone, cleanAddress(input.address), contact) } },
    );
  } catch (error) {
    if ((error as { code?: string } | null)?.code === UNIQUE_VIOLATION) return { workspace: null, errors: [slugTaken()] };
    throw error;
  }
  return { workspace: { slug: input.slug, name: legalName }, errors: [] };
}
