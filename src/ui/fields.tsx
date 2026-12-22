"use client";

import { AlertCircle } from "lucide-react";
import { useEffect, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { get, useFormContext, useWatch } from "react-hook-form";
import { normalPhone } from "@/modules/crm/rules";
import { browserOptions, countryOptions, useInBrowser } from "./places";
import { currencySymbol } from "./format";
import { cn } from "./cn";
import { useFormState } from "./form";
import { t } from "./messages";

interface FieldShellProps {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: ReactNode;
}

const hintId = (id: string) => `${id}-hint`;
const errorId = (id: string) => `${id}-error`;

/** Label above, hint and error below. A placeholder never replaces the label. */
function FieldShell({ id, label, hint, error, required, children }: FieldShellProps) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-base font-medium text-text">
        {label}
        {!required && <span className="ml-1 text-sm font-normal text-text-muted">({t("common.optional")})</span>}
      </label>
      {children}
      {hint && (
        <p id={hintId(id)} className="text-sm text-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId(id)} className="flex items-center gap-1 text-sm font-medium text-danger">
          <AlertCircle aria-hidden size={16} />
          {error}
        </p>
      )}
    </div>
  );
}

const CONTROL = cn(
  "w-full rounded-control border bg-surface px-3 text-base text-text",
  "read-only:bg-surface-muted disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-text-muted",
);

// Whether a mouse button or finger is down, for checks on leaving a field. One listener for the whole page.
let pointerPressed = false;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointerPressed = true), true);
  window.addEventListener("pointerup", () => setTimeout(() => (pointerPressed = false)), true);
  window.addEventListener("pointercancel", () => (pointerPressed = false), true);
}

/** Runs after the click that the pressed pointer is making. */
function afterClick(run: () => void) {
  window.addEventListener("pointerup", () => setTimeout(run), { once: true, capture: true });
}

/**
 * Runs the check of a field that was just left. Leaving by a press, such as on the save button, is checked after the
 * click: a message that appears or goes away earlier moves the button away from the pointer, and the click is lost.
 */
export function checkOnLeave(check: () => void): void {
  if (pointerPressed) afterClick(check);
  else check();
}

function useField(name: string, label: string) {
  const form = useFormContext();
  const state = useFormState();
  if (!form) throw new Error(`The field ${name} must be inside a Form.`);
  useEffect(() => state?.registerLabel(name, label), [state, name, label]);
  // A nested name, such as address.city, finds its error inside the object.
  const error = (get(form.formState.errors, name) as { message?: unknown } | undefined)?.message;
  const registered = form.register(name);
  const field = {
    ...registered,
    // Checked when leaving the field, once something was typed in it.
    onBlur: async (event: React.FocusEvent) => {
      const check = async () => {
        await registered.onBlur(event);
        if (form.getFieldState(name).isDirty) await form.trigger(name);
      };
      checkOnLeave(() => void check());
    },
  };
  return { form, field, error: typeof error === "string" ? error : undefined };
}

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "name" | "id"> {
  name: string;
  label: string;
  hint?: ReactNode;
  /** Long text in a text area. */
  multiline?: boolean;
  /** 48 px high, for phones and shared tablets. */
  touch?: boolean;
}

/** Text, email, number, date or long text, inside a Form. See docs/ui/components.md#textfield. */
export function TextField({ name, label, hint, multiline = false, touch = false, required, className, ...rest }: TextFieldProps) {
  const id = useId();
  const { field, error } = useField(name, label);
  const describedBy = [hint ? hintId(id) : null, error ? errorId(id) : null].filter(Boolean).join(" ") || undefined;
  const common = {
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    "aria-required": required || undefined,
    className: cn(CONTROL, error ? "border-danger" : "border-border-input", className),
  };
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      {multiline ? (
        <textarea {...common} rows={4} className={cn(common.className, "py-2")} {...field} />
      ) : (
        <input {...common} {...rest} className={cn(common.className, touch ? "min-h-control-touch" : "min-h-control")} {...field} />
      )}
    </FieldShell>
  );
}

export interface SelectFieldProps {
  name: string;
  label: string;
  hint?: ReactNode;
  options: { value: string; label: string }[];
  required?: boolean;
  /** Text of the empty choice. Without it there is none. */
  emptyLabel?: string;
}

/** Choice from a short list, inside a Form. A native select, so phones show their own picker. See docs/ui/components.md#selectfield. */
export function SelectField({ name, label, hint, options, required, emptyLabel }: SelectFieldProps) {
  const id = useId();
  const { field, error } = useField(name, label);
  const describedBy = [hint ? hintId(id) : null, error ? errorId(id) : null].filter(Boolean).join(" ") || undefined;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      <select
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        aria-required={required || undefined}
        className={cn(CONTROL, "min-h-control", error ? "border-danger" : "border-border-input")}
        {...field}
      >
        {emptyLabel !== undefined && <option value="">{emptyLabel}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
}

export interface CheckboxFieldProps {
  name: string;
  /** The text next to the box. It may hold links, such as to the terms. */
  label: ReactNode;
  /** The name of the field in messages about it, when the label is not plain text. */
  plainLabel: string;
  hint?: ReactNode;
}

/** One yes-or-no choice, inside a Form. The box and its text are one target. See docs/ui/components.md#checkboxfield. */
export function CheckboxField({ name, label, plainLabel, hint }: CheckboxFieldProps) {
  const id = useId();
  const { field, error } = useField(name, plainLabel);
  const describedBy = [hint ? hintId(id) : null, error ? errorId(id) : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-3">
        <input
          id={id}
          type="checkbox"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className="mt-0.5 size-5 shrink-0 accent-brand"
          {...field}
        />
        <label htmlFor={id} className="text-base text-text">
          {label}
        </label>
      </div>
      {hint && (
        <p id={hintId(id)} className="text-sm text-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId(id)} className="flex items-center gap-1 text-sm font-medium text-danger">
          <AlertCircle aria-hidden size={16} />
          {error}
        </p>
      )}
    </div>
  );
}

export interface RadioFieldProps {
  name: string;
  label: string;
  hint?: ReactNode;
  /** Each choice with an optional line under it that says what it does. */
  options: { value: string; label: string; hint?: string }[];
}

/**
 * One choice from two to five, all in view, inside a Form. Use it when the choices need a line each to explain them;
 * otherwise use SelectField. See docs/ui/components.md#radiofield.
 */
export function RadioField({ name, label, hint, options }: RadioFieldProps) {
  const id = useId();
  const { field, error } = useField(name, label);
  const describedBy = [hint ? hintId(id) : null, error ? errorId(id) : null].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset aria-describedby={describedBy} aria-invalid={error ? true : undefined} className="flex flex-col gap-1">
      <legend className="mb-1 text-base font-medium text-text">{label}</legend>
      {options.map((option) => (
        <label key={option.value} className="flex min-h-control cursor-pointer items-start gap-3 py-1 text-base text-text">
          <input type="radio" value={option.value} className="mt-0.5 size-5 shrink-0 accent-brand" {...field} />
          <span>
            {option.label}
            {option.hint && <span className="block text-sm text-text-muted">{option.hint}</span>}
          </span>
        </label>
      ))}
      {hint && (
        <p id={hintId(id)} className="text-sm text-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId(id)} className="flex items-center gap-1 text-sm font-medium text-danger">
          <AlertCircle aria-hidden size={16} />
          {error}
        </p>
      )}
    </fieldset>
  );
}

export interface ChecksFieldProps {
  name: string;
  label: string;
  hint?: ReactNode;
  options: { value: string; label: string }[];
  required?: boolean;
}

/** Several choices from a short list, inside a Form. The value is the list of the chosen values. */
export function ChecksField({ name, label, hint, options, required }: ChecksFieldProps) {
  const id = useId();
  const { field, error } = useField(name, label);
  const form = useFormContext();
  // The value is always a list. Left to the browser, react-hook-form gives a lone box its value or false, not a list.
  const chosen = (useWatch({ name }) as string[] | undefined) ?? [];
  const toggle = (value: string) =>
    form.setValue(name, chosen.includes(value) ? chosen.filter((entry) => entry !== value) : [...chosen, value], { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
  const describedBy = [hint ? hintId(id) : null, error ? errorId(id) : null].filter(Boolean).join(" ") || undefined;
  return (
    <fieldset aria-describedby={describedBy} aria-invalid={error ? true : undefined} className="flex flex-col gap-1">
      <legend className="mb-1 text-base font-medium text-text">
        {label}
        {!required && <span className="ml-1 text-sm font-normal text-text-muted">({t("common.optional")})</span>}
      </legend>
      {options.map((option) => (
        <label key={option.value} className="flex min-h-control items-center gap-3 text-base text-text">
          <input type="checkbox" value={option.value} className="size-5 shrink-0 accent-brand" {...field} checked={chosen.includes(option.value)} onChange={() => toggle(option.value)} />
          {option.label}
        </label>
      ))}
      {hint && (
        <p id={hintId(id)} className="text-sm text-text-muted">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId(id)} className="flex items-center gap-1 text-sm font-medium text-danger">
          <AlertCircle aria-hidden size={16} />
          {error}
        </p>
      )}
    </fieldset>
  );
}

export interface MoneyFieldProps {
  name: string;
  label: string;
  /** Three letters, such as USD. Amounts are always in the currency of the company. */
  currency: string;
  hint?: ReactNode;
  required?: boolean;
}

/**
 * An amount with its currency, inside a Form. The value is the text a person types, such as "140.00"; parseMoney
 * in format.ts turns it into cents. See docs/ui/components.md#moneyfield.
 */
export function MoneyField({ name, label, currency, hint, required }: MoneyFieldProps) {
  const id = useId();
  const { field, error } = useField(name, label);
  const describedBy = [hint ? hintId(id) : null, error ? errorId(id) : null].filter(Boolean).join(" ") || undefined;
  return (
    <FieldShell id={id} label={label} hint={hint} error={error} required={required}>
      <div className={cn("flex items-center rounded-control border bg-surface focus-within:outline-2 focus-within:outline-brand", error ? "border-danger" : "border-border-input")}>
        <span aria-hidden className="pl-3 text-base text-text-muted">
          {currencySymbol(currency)}
        </span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          aria-required={required || undefined}
          className="min-h-control w-full rounded-control bg-transparent px-2 text-base text-text outline-none disabled:cursor-not-allowed disabled:text-text-muted"
          {...field}
        />
        <span className="pr-3 text-sm text-text-muted">{currency}</span>
      </div>
    </FieldShell>
  );
}

export interface AddressFieldProps {
  /** The object of the address in the form values, such as `address`, with line1, line2, city, region, postalCode and country. */
  name: string;
  /** The legend of the group. */
  label: string;
  required?: boolean;
}

/**
 * An address entered by hand, inside a Form. Suggestions and the map point come with the Geocoder of the pilot.
 * See docs/ui/components.md#addressfield.
 */
export function AddressField({ name, label, required }: AddressFieldProps) {
  const inBrowser = useInBrowser();
  const form = useFormContext();
  const countries = browserOptions(inBrowser, countryOptions, String(form.getValues(`${name}.country`) ?? ""));
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-2 text-base font-semibold text-text">{label}</legend>
      <TextField name={`${name}.line1`} label={t("fields.address.line1")} required={required} autoComplete="address-line1" />
      <TextField name={`${name}.line2`} label={t("fields.address.line2")} autoComplete="address-line2" />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name={`${name}.city`} label={t("fields.address.city")} required={required} autoComplete="address-level2" />
        <TextField name={`${name}.region`} label={t("fields.address.region")} required={required} autoComplete="address-level1" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField name={`${name}.postalCode`} label={t("fields.address.postalCode")} required={required} autoComplete="postal-code" />
        <SelectField name={`${name}.country`} label={t("fields.address.country")} required={required} options={countries} />
      </div>
    </fieldset>
  );
}

export interface PhoneFieldProps {
  name: string;
  label: string;
  /** Two letters, ISO 3166: the country of a number typed without a country code. */
  country: string;
  required?: boolean;
}

/**
 * A phone as a person types it, inside a Form. The hint shows how it is saved: E.164, with the country of the company
 * for a number without a country code. The schema of the form checks it with `phoneProblem`. See docs/ui/components.md#phonefield.
 */
export function PhoneField({ name, label, country, required }: PhoneFieldProps) {
  const form = useFormContext();
  const value = String(useWatch({ control: form.control, name }) ?? "");
  const saved = value.trim() ? normalPhone(value, country) : null;
  return (
    <TextField
      name={name}
      label={label}
      type="tel"
      inputMode="tel"
      autoComplete="tel"
      required={required}
      hint={saved ? t("fields.phone.savedAs", { phone: saved }) : t("fields.phone.hint")}
    />
  );
}

/** Why a phone is refused: null if it is empty or a possible number of the country. */
export function phoneProblem(value: string, country: string): string | null {
  return !value.trim() || normalPhone(value, country) ? null : t("fields.phone.invalid");
}
