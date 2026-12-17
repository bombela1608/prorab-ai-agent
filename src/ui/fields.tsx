"use client";

import { AlertCircle } from "lucide-react";
import { useEffect, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { useFormContext } from "react-hook-form";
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

function useField(name: string, label: string) {
  const form = useFormContext();
  const state = useFormState();
  if (!form) throw new Error(`The field ${name} must be inside a Form.`);
  useEffect(() => {
    state?.registerLabel(name, label);
  }, [state, name, label]);
  const error = form.formState.errors[name]?.message;
  const registered = form.register(name);
  const field = {
    ...registered,
    // Checked when leaving the field, once something was typed in it.
    onBlur: async (event: React.FocusEvent) => {
      const check = async () => {
        await registered.onBlur(event);
        if (form.getFieldState(name).isDirty) await form.trigger(name);
      };
      // Leaving by a press, such as on the save button, is checked after the click. A message that appears or goes away
      // earlier moves the button away from the pointer, and the click is lost.
      if (pointerPressed) afterClick(() => void check());
      else await check();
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
