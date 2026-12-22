import type { ReactNode } from "react";
import { Callout } from "@/ui/callout";
import { formatAddress } from "@/ui/format";
import { hasMessage, t } from "@/ui/messages";
import { ADDRESS_SAVE_PATH, PROFILE_SAVE_PATH } from "../paths";
import { FIELDS, KEY_FIELD, NEW_ADDRESS, type ProfileForm } from "./form";

// The forms of the profile page as plain HTML, so saving works without JavaScript. A refused form shows the reason above
// its fields and marks the field that the server named.

/** A refused form from the address of the page. */
export interface Refusal {
  form: ProfileForm;
  reason: string;
  field: string | null;
  address: string | null;
}

const CONTROL = "w-full min-h-control-touch rounded-control border bg-surface px-3 text-base text-text";
const SUBMIT = "inline-flex min-h-control-touch items-center justify-center self-start rounded-control bg-brand px-4 font-medium text-on-brand hover:bg-brand-hover";

function refusalText(reason: string): string {
  const key = `portal.profile.refused.${reason}`;
  return t(hasMessage(key) ? key : "portal.profile.refused.other");
}

/** A labelled text input. `invalid` marks it and points to the refusal above the form. */
function Input({
  id,
  name,
  label,
  hint,
  invalid,
  errorId,
  ...rest
}: { id: string; name: string; label: string; hint?: string; invalid: boolean; errorId: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "id" | "name">) {
  const hintId = `${id}-hint`;
  const describedBy = [hint ? hintId : null, invalid ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {hint && (
        <p id={hintId} className="text-sm text-text-muted">
          {hint}
        </p>
      )}
      <input id={id} name={name} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={`${CONTROL} ${invalid ? "border-danger" : "border-border-input"}`} {...rest} />
    </div>
  );
}

function Refused({ id, refused }: { id: string; refused: Refusal | null }) {
  if (!refused) return null;
  return (
    <div id={id}>
      <Callout tone="danger" live>
        {refusalText(refused.reason)}
      </Callout>
    </div>
  );
}

/** Name, phone, language, and the email of the sign-in, which cannot be changed here. */
export function DetailsForm({
  profile,
  refused,
  saved,
  changeKey,
}: {
  profile: { displayName: string; email: string; phone: string | null; locale: string | null };
  refused: Refusal | null;
  saved: boolean;
  changeKey: string;
}) {
  const errorId = "details-error";
  const invalid = (field: string) => refused?.field === field;
  return (
    <section id="details" aria-labelledby="details-title" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
      <h2 id="details-title" className="text-lg font-semibold">
        {t("portal.profile.details")}
      </h2>
      {saved && (
        <Callout tone="success" live>
          {t("portal.profile.saved")}
        </Callout>
      )}
      <Refused id={errorId} refused={refused} />
      <form method="post" action={PROFILE_SAVE_PATH} className="flex flex-col gap-3">
        <input type="hidden" name={KEY_FIELD} value={changeKey} />
        <Input id="profile-name" name={FIELDS.displayName} label={t("portal.profile.name")} defaultValue={profile.displayName} required autoComplete="name" invalid={invalid(FIELDS.displayName)} errorId={errorId} />
        <Input id="profile-phone" name={FIELDS.phone} label={t("portal.profile.phone")} type="tel" defaultValue={profile.phone ?? ""} autoComplete="tel" invalid={invalid(FIELDS.phone)} errorId={errorId} />
        <div className="flex flex-col gap-1">
          <label htmlFor="profile-locale" className="font-medium">
            {t("portal.profile.language")}
          </label>
          <select id="profile-locale" name={FIELDS.locale} defaultValue={profile.locale ?? "en-US"} className={`${CONTROL} border-border-input`}>
            <option value="en-US">{t("portal.profile.languages.en-US")}</option>
          </select>
        </div>
        <dl className="flex flex-col gap-1">
          <dt className="font-medium">{t("portal.profile.email")}</dt>
          <dd className="[overflow-wrap:anywhere]">{profile.email}</dd>
          <dd className="text-sm text-text-muted">{t("portal.profile.emailHint")}</dd>
        </dl>
        <button type="submit" className={SUBMIT}>
          {t("portal.profile.save")}
        </button>
      </form>
    </section>
  );
}

interface SavedAddress {
  id: string;
  label: string | null;
  accessNotes: string | null;
  address: { line1: string; line2: string | null; city: string; region: string; postalCode: string };
}

/**
 * One saved address, closed with its text as the summary and its form inside; or, without `saved`, the form of a new
 * address. A refused form opens.
 */
export function AddressForm({ saved, refused, changeKey, openAtStart = false }: { saved: SavedAddress | null; refused: Refusal | null; changeKey: string; openAtStart?: boolean }) {
  const key = saved?.id ?? NEW_ADDRESS;
  const prefix = `address-${key}`;
  const errorId = `${prefix}-error`;
  const invalid = (field: string) => refused?.field === field;
  const summary: ReactNode = saved ? (
    <span className="flex flex-col">
      <span className="font-medium">{saved.label ?? t("portal.profile.addressFallback")}</span>
      <span className="text-sm text-text-muted">{formatAddress(saved.address)}</span>
    </span>
  ) : (
    <span className="font-medium">{t("portal.profile.add")}</span>
  );
  return (
    <details id={prefix} open={openAtStart || refused !== null} className="rounded-card border border-border bg-surface">
      <summary className="flex min-h-control-touch cursor-pointer items-center px-4 py-2">{summary}</summary>
      <div className="flex flex-col gap-3 border-t border-border p-4">
        <Refused id={errorId} refused={refused} />
        <form method="post" action={ADDRESS_SAVE_PATH} aria-label={saved ? t("portal.profile.edit", { label: saved.label ?? formatAddress(saved.address) }) : t("portal.profile.add")} className="flex flex-col gap-3">
          <input type="hidden" name={KEY_FIELD} value={changeKey} />
          {saved && <input type="hidden" name={FIELDS.id} value={saved.id} />}
          <Input id={`${prefix}-label`} name={FIELDS.label} label={t("portal.profile.label")} hint={t("portal.profile.labelHint")} defaultValue={saved?.label ?? ""} invalid={invalid(FIELDS.label)} errorId={errorId} />
          <Input id={`${prefix}-line1`} name={FIELDS.line1} label={t("portal.profile.line1")} defaultValue={saved?.address.line1 ?? ""} required autoComplete="address-line1" invalid={invalid(FIELDS.line1)} errorId={errorId} />
          <Input id={`${prefix}-line2`} name={FIELDS.line2} label={t("portal.profile.line2")} defaultValue={saved?.address.line2 ?? ""} autoComplete="address-line2" invalid={invalid(FIELDS.line2)} errorId={errorId} />
          <Input id={`${prefix}-city`} name={FIELDS.city} label={t("portal.profile.city")} defaultValue={saved?.address.city ?? ""} required autoComplete="address-level2" invalid={invalid(FIELDS.city)} errorId={errorId} />
          <div className="grid grid-cols-2 gap-3">
            <Input id={`${prefix}-region`} name={FIELDS.region} label={t("portal.profile.region")} defaultValue={saved?.address.region ?? ""} required autoComplete="address-level1" invalid={invalid(FIELDS.region)} errorId={errorId} />
            <Input id={`${prefix}-postal`} name={FIELDS.postalCode} label={t("portal.profile.postalCode")} defaultValue={saved?.address.postalCode ?? ""} required autoComplete="postal-code" inputMode="numeric" invalid={invalid(FIELDS.postalCode)} errorId={errorId} />
          </div>
          <Input id={`${prefix}-notes`} name={FIELDS.accessNotes} label={t("portal.profile.accessNotes")} hint={t("portal.profile.accessHint")} defaultValue={saved?.accessNotes ?? ""} invalid={invalid(FIELDS.accessNotes)} errorId={errorId} />
          <button type="submit" className={SUBMIT}>
            {t("portal.profile.saveAddress")}
          </button>
        </form>
      </div>
    </details>
  );
}
