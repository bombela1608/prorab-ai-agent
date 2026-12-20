import { z } from "zod";
import type { Transaction } from "@/platform/db";
import { t } from "@/ui/messages";

// The phone and email of the company (#243, decided by team in owner's absence, owner may revisit). Both are optional.
// They are one company setting, so one change saves both; asked for at creation and changed in Settings → Locations.
// The invoice page, the PDF and the emails to customers show them. An empty text means none.

/** Longest phone of a company: an international number with spaces and an extension fits. */
export const COMPANY_PHONE_MAX = 30;
/** Longest email address, as RFC 5321 allows. */
export const COMPANY_EMAIL_MAX = 254;
export const CONTACT_SETTING = "company.contact";

/** Digits, spaces, "+", "-", ".", "(" and ")", with at least one digit. */
const PHONE_PATTERN = /^[+()\d\s.-]*\d[+()\d\s.-]*$/;

export const companyPhone = z
  .string()
  .trim()
  .max(COMPANY_PHONE_MAX)
  .refine((value) => value === "" || PHONE_PATTERN.test(value));

export const companyEmail = z
  .string()
  .trim()
  .max(COMPANY_EMAIL_MAX)
  .refine((value) => value === "" || z.email().safeParse(value).success);

export const companyContact = z.object({ phone: companyPhone, email: companyEmail });
export type CompanyContact = z.infer<typeof companyContact>;
export const NO_CONTACT: CompanyContact = { phone: "", email: "" };

/** The contact in a stored or listed setting value; none when it is missing or not readable. */
export function contactOf(value: unknown): CompanyContact {
  const parsed = companyContact.safeParse(value);
  return parsed.success ? parsed.data : NO_CONTACT;
}

/** The two fields in a form, with the messages that a person reads. The company form and the settings use them. */
export const contactFields = {
  phone: z
    .string()
    .trim()
    .max(COMPANY_PHONE_MAX, t("errors.tooLongMax", { max: COMPANY_PHONE_MAX }))
    .refine((value) => companyPhone.safeParse(value).success, t("companyContact.phoneInvalid")),
  email: z
    .string()
    .trim()
    .max(COMPANY_EMAIL_MAX, t("errors.tooLongMax", { max: COMPANY_EMAIL_MAX }))
    .refine((value) => companyEmail.safeParse(value).success, t("companyContact.emailInvalid")),
};

export interface ContactProblem {
  part: keyof CompanyContact;
  reason: "too_long" | "invalid";
  message: string;
}

/** What is wrong with a phone and email given together, as at the creation of a company. */
export function contactProblems(contact: Partial<CompanyContact>): ContactProblem[] {
  const problems: ContactProblem[] = [];
  const phone = contact.phone?.trim() ?? "";
  const email = contact.email?.trim() ?? "";
  if (phone.length > COMPANY_PHONE_MAX) problems.push({ part: "phone", reason: "too_long", message: "The phone is too long." });
  else if (!companyPhone.safeParse(phone).success) problems.push({ part: "phone", reason: "invalid", message: "The phone is not valid." });
  if (email.length > COMPANY_EMAIL_MAX) problems.push({ part: "email", reason: "too_long", message: "The email is too long." });
  else if (!companyEmail.safeParse(email).success) problems.push({ part: "email", reason: "invalid", message: "The email is not valid." });
  return problems;
}

/** The phone and email of the company in this transaction; empty when not given. Cost: one query. */
export async function readContact(tx: Transaction): Promise<CompanyContact> {
  const row = await tx.tenantSetting.findFirst({ where: { key: CONTACT_SETTING }, select: { value: true } });
  return contactOf(row?.value);
}
