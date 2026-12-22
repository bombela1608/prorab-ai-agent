"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FormProvider, get, useForm, type DefaultValues, type FieldValues, type Path, type Resolver } from "react-hook-form";
import type { z } from "zod";
import { Button } from "./button";
import { Callout } from "./callout";
import { goToSignIn, newKey } from "./data/client";
import { describeFailure, KEY_REUSED, type Failure, type Outcome, type UserErrorShape } from "./data/outcome";
import { readOnlyReason as readOnlyReasonOf, useOptionalShell } from "./data/shell";
import { draftValues } from "./form-draft";
import { errorsWithoutInput, leafErrors } from "./form-errors";
import { t } from "./messages";

/** What the submit function gets besides the values. */
export interface Attempt {
  /** The idempotency key of this attempt. It stays the same for retries and after a corrected refusal. */
  key: string;
  /** The version the person saw, or the newer one after "Keep mine". */
  version: number | null | undefined;
}

interface FormState {
  pending: boolean;
  readOnly: boolean;
  /** Names the field in messages. Returns the call that forgets it, for a field that is removed (#172). */
  registerLabel: (name: string, label: string) => () => void;
}

const FormContext = createContext<FormState | null>(null);

interface Difference {
  name: string;
  label: string;
  yours: string;
  theirs: string;
}

export function useFormState(): FormState | null {
  return useContext(FormContext);
}

export interface FormProps<Values extends FieldValues> {
  /** Unique on the page. Also names the draft that is kept when sign-in opens in between. */
  id: string;
  schema: z.ZodType<Values, Values>;
  defaultValues: Values;
  /** The version of the record that the form edits. */
  version?: number | null;
  /** Sends the change. Use useRunChange. */
  submit: (values: Values, attempt: Attempt) => Promise<Outcome<unknown>>;
  /** After a success, with the saved record. */
  onSaved?: (record: unknown) => void;
  /** Turns the current record of a `version_old` answer into values of the form. */
  toValues?: (current: unknown) => Values;
  /** Reads the version of the current record of a `version_old` answer. */
  versionOf?: (current: unknown) => number;
  /** Loads the record again after INVALID_TRANSITION or GUARD_FAILED. */
  onReload?: () => void;
  /** The list to go back to after NOT_FOUND. */
  listHref?: string;
  onDirtyChange?: (dirty: boolean) => void;
  submitLabel?: string;
  /** Buttons before the save button, such as Cancel. */
  secondaryActions?: ReactNode;
  /**
   * True for a refusal that the page shows itself, such as a known customer with a link to them. The form then adds no
   * message of its own, so the person does not read the same thing twice (#256).
   */
  shownByPage?: (errors: UserErrorShape[]) => boolean;
  children: ReactNode;
}

const draftKey = (id: string) => `form-draft:${typeof window === "undefined" ? "" : window.location.pathname}:${id}`;

/**
 * Connects fields, checks and errors, and handles every answer of the API in one way.
 * Fields are checked when leaving them and the whole form when saving. The save button is never disabled because of errors.
 * See "Changing data" and "Forms" in docs/ui/README.md.
 */
export function Form<Values extends FieldValues>({
  id,
  schema,
  defaultValues,
  version,
  submit,
  onSaved,
  toValues,
  versionOf = (current) => (current as { version: number }).version,
  onReload,
  listHref,
  onDirtyChange,
  submitLabel = t("common.save"),
  secondaryActions,
  shownByPage,
  children,
}: FormProps<Values>) {
  const methods = useForm<Values>({
    resolver: zodResolver(schema as never) as unknown as Resolver<Values>,
    defaultValues: defaultValues as DefaultValues<Values>,
    // Fields check themselves when left, once something was typed (see useField). An untouched empty field is
    // reported on save, so an error appearing on blur never moves the save button away from the pointer. Also after a
    // failed save nothing else checks: with "onBlur", adding a row to a list checked the new, empty row at once (#256).
    mode: "onSubmit",
    reValidateMode: "onSubmit",
    shouldFocusError: true,
  });
  const shell = useOptionalShell();
  const readOnlyReason = readOnlyReasonOf(shell);
  const readOnly = readOnlyReason !== null;
  // The demo shows its forms, so they can be filled in; only saving is switched off (PILOT-F10).
  const fieldsLocked = readOnly && !shell?.isDemo;
  const [key, setKey] = useState(newKey);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  // For `version_old`: the saved record as values of the form, and the fields that differ from what the person typed.
  const [conflict, setConflict] = useState<{ current: unknown; values: Values | null; differences: Difference[] } | null>(null);
  const versionRef = useRef(version);
  // A newer version from the page, such as after a reload while the form stays open, is the one the next save sends (#172).
  useEffect(() => {
    versionRef.current = version;
  }, [version]);
  const labels = useRef(new Map<string, string>());
  // The form itself, not document.getElementById: a heading may carry the same id, as on Settings → Locations.
  const formRef = useRef<HTMLFormElement>(null);
  const { isDirty } = methods.formState;

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  // A draft kept before sign-in comes back here.
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(draftKey(id));
      if (saved) {
        window.sessionStorage.removeItem(draftKey(id));
        methods.reset({ ...defaultValues, ...JSON.parse(saved) }, { keepDefaultValues: true });
      }
    } catch {
      // Without storage the draft is lost, as on any other page.
    }
  }, [id, methods, defaultValues]);

  const registerLabel = useCallback((name: string, label: string) => {
    labels.current.set(name, label);
    return () => {
      if (labels.current.get(name) === label) labels.current.delete(name);
    };
  }, []);

  const send = useCallback(
    async (values: Values) => {
      setPending(true);
      setFailure(null);
      let outcome: Outcome<unknown>;
      try {
        outcome = await submit(values, { key, version: versionRef.current });
      } catch {
        // A submit that throws is a fault of ours; the button must not stay busy for ever.
        outcome = { kind: "failed", code: "INTERNAL", message: "", requestId: null };
      }
      setPending(false);
      if (outcome.kind === "ok") {
        setKey(newKey());
        methods.reset(values);
        onSaved?.(outcome.value);
        return;
      }
      // The key saved other values before, whose answer was lost; the next save is a new attempt (#172).
      if (outcome.kind === "refused" && outcome.errors.some((error) => error.reason === KEY_REUSED)) setKey(newKey());
      if (outcome.kind === "refused" && shownByPage?.(outcome.errors)) {
        setConflict(null);
        setFailure(null);
        return;
      }
      const described = describeFailure(outcome, new Set(labels.current.keys()));
      if (described.kind === "signIn") {
        try {
          const secrets = [...(formRef.current?.querySelectorAll<HTMLInputElement>("input[type=password][name]") ?? [])].map((input) => input.name);
          window.sessionStorage.setItem(draftKey(id), JSON.stringify(draftValues(methods.getValues(), secrets)));
        } catch {
          // The draft cannot be kept; sign-in still opens.
        }
        goToSignIn();
        return;
      }
      if (described.kind === "fields") {
        described.errors.forEach((error, index) =>
          methods.setError(error.name as Path<Values>, { type: "server", message: error.text }, { shouldFocus: index === 0 }),
        );
      }
      if (described.kind === "message" && described.reload) onReload?.();
      if (described.kind === "conflict") {
        const saved = toValues ? toValues(described.current) : null;
        const differences = saved
          ? [...labels.current.entries()]
              // Nested names, such as address.city, are read inside the values. Groups, such as opening hours, are not listed.
              .filter(([name]) => typeof get(values, name) !== "object")
              .map(([name, label]) => ({ name, label, yours: String(get(values, name) ?? ""), theirs: String(get(saved, name) ?? "") }))
              .filter((row) => row.yours !== row.theirs)
          : [];
        setConflict({ current: described.current, values: saved, differences });
      } else {
        setConflict(null);
      }
      setFailure(described);
    },
    [submit, key, methods, onSaved, onReload, id, toValues, shownByPage],
  );

  const onSubmit = useCallback(
    (event?: React.BaseSyntheticEvent) =>
      // Enter in a field of a read-only form sends nothing: its save button is disabled.
      readOnly ? event?.preventDefault() : methods.handleSubmit(send, (errors) => {
        // An error on a value that no input shows, such as a stored value of a group, is named above the fields.
        // Without it the save stopped without a word (#378).
        const hasInput = (name: string) => Boolean(formRef.current?.querySelector(`[name="${CSS.escape(name)}"]`));
        const hidden = errorsWithoutInput(errors, hasInput, labels.current);
        const shown = leafErrors(errors).filter((error) => hasInput(error.name)).map((error) => ({ name: error.name, text: error.message }));
        setFailure(hidden.length > 0 ? { kind: "fields", errors: shown, others: hidden } : null);
        const first = Object.keys(errors)[0];
        if (first) methods.setFocus(first as Path<Values>);
      })(event),
    [methods, send, readOnly],
  );

  return (
    <FormContext.Provider value={{ pending, readOnly, registerLabel }}>
      <FormProvider {...methods}>
        {/* POST: a form sent before React has started is sent by the browser itself, and must not put its values,
            such as a password, into the address (issue #16). */}
        <form ref={formRef} id={id} method="post" noValidate onSubmit={onSubmit} className="flex flex-col gap-4" aria-busy={pending || undefined}>
          {readOnlyReason && <Callout tone="warning">{readOnlyReason}</Callout>}
          {failure?.kind === "fields" && (
            <Callout tone="danger" live>
              <p>{failure.errors.length === 0 && failure.others?.length ? t("errors.valuesNotShown") : t("errors.fixFields")}</p>
              {failure.others?.map((text) => <p key={text}>{text}</p>)}
            </Callout>
          )}
          {failure?.kind === "message" && (
            <Callout
              tone="danger"
              live
              action={
                failure.retry ? (
                  <Button type="submit" pending={pending}>
                    {t("common.tryAgain")}
                  </Button>
                ) : failure.notFound && listHref ? (
                  <Link href={listHref} className="font-medium text-brand underline">
                    {t("errors.backToList")}
                  </Link>
                ) : undefined
              }
            >
              <p>{failure.text}</p>
              {failure.reference && <p className="text-sm text-text-muted">{t("common.reference", { id: failure.reference })}</p>}
            </Callout>
          )}
          {failure?.kind === "conflict" && conflict && (
            <Callout
              tone="warning"
              live
              title={t("errors.conflictTitle")}
              action={
                <div className="flex flex-wrap gap-2">
                  <Button
                    onClick={() => {
                      versionRef.current = versionOf(conflict.current);
                      void onSubmit();
                    }}
                  >
                    {t("errors.keepMine")}
                  </Button>
                  <Button
                    tone="quiet"
                    onClick={() => {
                      versionRef.current = versionOf(conflict.current);
                      if (conflict.values) methods.reset(conflict.values);
                      setFailure(null);
                      setConflict(null);
                      onReload?.();
                    }}
                  >
                    {t("errors.useTheirs")}
                  </Button>
                </div>
              }
            >
              <p>{t("errors.conflictHint")}</p>
              {conflict.differences.length > 0 && (
                <dl className="mt-2 space-y-2">
                  {conflict.differences.map((row) => (
                    <div key={row.name}>
                      <dt className="font-medium">{row.label}</dt>
                      <dd className="text-sm">
                        {t("errors.conflictYours")}: {row.yours || "—"} · {t("errors.conflictTheirs")}: {row.theirs || "—"}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </Callout>
          )}
          <fieldset disabled={fieldsLocked} className="flex flex-col gap-4">
            {children}
          </fieldset>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            {secondaryActions}
            <Button type="submit" tone="primary" pending={pending} disabledReason={readOnlyReason ?? undefined}>
              {pending ? t("common.saving") : submitLabel}
            </Button>
          </div>
        </form>
      </FormProvider>
    </FormContext.Provider>
  );
}
