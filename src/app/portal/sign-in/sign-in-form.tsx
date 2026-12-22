"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Callout } from "@/ui/callout";
import { hasMessage, t } from "@/ui/messages";
import { PORTAL_HOME_PATH, PORTAL_SIGN_IN_PATH, SIGN_IN_CONFIRM_PATH, SIGN_IN_REQUEST_PATH } from "../paths";

// The steps of the sign-in of a customer (PILOT-B7, PILOT-F6). The code page stays open and takes the code pasted as a
// whole. The link of the email opens this page with the token in the fragment; the page reads it, takes it out of the
// address, and signs in only when the customer selects "Sign in", because mail programs open links to check them.

/** Digits of the code in the email, as SIGN_IN_CODE_DIGITS of the server. */
const CODE_DIGITS = 6;
const CONTROL = "w-full min-h-control-touch rounded-control border bg-surface px-3 text-base text-text";
const SUBMIT = "inline-flex min-h-control-touch items-center justify-center rounded-control bg-brand px-4 font-medium text-on-brand hover:bg-brand-hover disabled:opacity-60";
const QUIET = "inline-flex min-h-control-touch items-center self-start font-medium text-text underline";

type Step = { kind: "email" } | { kind: "code"; email: string; again: boolean } | { kind: "link"; token: string };

/** The reason of a refused step, as a key of portal.signIn.refused. */
function reasonOf(status: number, body: { code?: string; reason?: string; errors?: { field: string }[] } | null): string {
  if (status === 429) return "RATE_LIMITED";
  if (body?.reason === "code_invalid") return "code_invalid";
  const field = body?.errors?.[0]?.field;
  if (field === "email") return "email";
  if (field === "display_name" && body?.reason && hasMessage(`portal.signIn.refused.${body.reason}`)) return body.reason;
  return "other";
}

async function post(path: string, body: Record<string, unknown>) {
  const answer = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" });
  const parsed = answer.status === 204 ? null : ((await answer.json().catch(() => null)) as { code?: string; reason?: string; errors?: { field: string }[] } | null);
  return { status: answer.status, body: parsed };
}

function Field({ id, label, hint, invalid, errorId, ...rest }: { id: string; label: string; hint?: string; invalid: boolean; errorId: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "id">) {
  const describedBy = [hint ? `${id}-hint` : null, invalid ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-text-muted">
          {hint}
        </p>
      )}
      <input id={id} aria-invalid={invalid || undefined} aria-describedby={describedBy} className={`${CONTROL} ${invalid ? "border-danger" : "border-border-input"}`} {...rest} />
    </div>
  );
}

function Terms() {
  const [before, after] = t("portal.signIn.terms").split("{terms}");
  return (
    <p className="text-sm text-text-muted">
      {before}
      <a href="/terms" target="_blank" rel="noopener" className="font-medium text-text underline">
        {t("portal.signIn.termsLink")}
      </a>
      {after}
    </p>
  );
}

export function SignInForm({ termsVersion }: { termsVersion: string }) {
  const id = useId();
  const errorId = `${id}-error`;
  const [step, setStep] = useState<Step>({ kind: "email" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [needsName, setNeedsName] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);

  // The token of a link is only in the fragment. It leaves the address at once, so it stays out of the history.
  useEffect(() => {
    const token = window.location.hash.slice(1);
    if (!token) return;
    window.history.replaceState(null, "", PORTAL_SIGN_IN_PATH);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the fragment exists only in the browser, after hydration.
    setStep({ kind: "link", token });
  }, []);

  useEffect(() => {
    if (step.kind !== "email") heading.current?.focus();
  }, [step]);

  const invalid = (field: "email" | "code" | "name") =>
    refused !== null && ((field === "email" && refused === "email") || (field === "code" && refused === "code_invalid") || (field === "name" && (refused === "required" || refused === "too_long")));

  async function run(action: () => Promise<void>) {
    setWorking(true);
    setRefused(null);
    try {
      await action();
    } catch {
      setRefused("other");
    } finally {
      setWorking(false);
    }
  }

  const askForLink = (again: boolean) =>
    run(async () => {
      const answer = await post(SIGN_IN_REQUEST_PATH, { email });
      if (answer.status !== 202) return setRefused(reasonOf(answer.status, answer.body));
      setCode("");
      setStep({ kind: "code", email: email.trim(), again });
    });

  const confirm = (proof: Record<string, unknown>) =>
    run(async () => {
      const answer = await post(SIGN_IN_CONFIRM_PATH, { ...proof, terms_version: termsVersion, ...(needsName ? { display_name: name } : {}) });
      if (answer.status === 200) {
        window.location.assign(PORTAL_HOME_PATH);
        return;
      }
      const reason = reasonOf(answer.status, answer.body);
      if (answer.body?.errors?.[0]?.field === "display_name") setNeedsName(true);
      // A new customer is asked for a name first, without an error: the link or code is still good.
      setRefused(reason === "required" && !needsName ? null : reason);
    });

  const submit = (event: FormEvent, action: () => void) => {
    event.preventDefault();
    if (!working) action();
  };

  const refusal: ReactNode = refused && (
    <div id={errorId}>
      <Callout tone="danger" live>
        {t(hasMessage(`portal.signIn.refused.${refused}`) ? (`portal.signIn.refused.${refused}` as never) : "portal.signIn.refused.other")}
      </Callout>
    </div>
  );

  const nameField = needsName && (
    <Field id={`${id}-name`} label={t("portal.signIn.name")} hint={t("portal.signIn.nameHint")} value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required invalid={invalid("name")} errorId={errorId} />
  );

  if (step.kind === "link") {
    return (
      <section className="flex flex-col gap-4">
        <h1 ref={heading} tabIndex={-1} className="font-heading text-2xl font-semibold">
          {t("portal.signIn.linkTitle")}
        </h1>
        <p>{t("portal.signIn.linkText")}</p>
        {refusal}
        <form onSubmit={(event) => submit(event, () => confirm({ token: step.token }))} className="flex flex-col gap-3">
          {nameField}
          <Terms />
          <button type="submit" className={SUBMIT} aria-disabled={working || undefined}>
            {working ? t("portal.signIn.working") : t("portal.signIn.signIn")}
          </button>
        </form>
        {refused === "code_invalid" && (
          <a href={PORTAL_SIGN_IN_PATH} className={QUIET}>
            {t("portal.signIn.newLink")}
          </a>
        )}
      </section>
    );
  }

  if (step.kind === "code") {
    return (
      <section className="flex flex-col gap-4">
        <h1 ref={heading} tabIndex={-1} className="font-heading text-2xl font-semibold">
          {t("portal.signIn.codeTitle")}
        </h1>
        <p>{t(step.again ? "portal.signIn.sentAgain" : "portal.signIn.codeSent", { email: step.email })}</p>
        {refusal}
        <form onSubmit={(event) => submit(event, () => confirm({ email: step.email, code }))} className="flex flex-col gap-3">
          <Field
            id={`${id}-code`}
            label={t("portal.signIn.code")}
            hint={t("portal.signIn.codeHint")}
            value={code}
            // A pasted code keeps only its digits, so "417 902" or a code copied with spaces works.
            onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, CODE_DIGITS))}
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            invalid={invalid("code")}
            errorId={errorId}
          />
          {nameField}
          <Terms />
          <button type="submit" className={SUBMIT} aria-disabled={working || undefined}>
            {working ? t("portal.signIn.working") : t("portal.signIn.continue")}
          </button>
        </form>
        <div className="flex flex-wrap gap-x-6">
          <button type="button" className={QUIET} onClick={() => !working && askForLink(true)}>
            {t("portal.signIn.again")}
          </button>
          <button
            type="button"
            className={QUIET}
            onClick={() => {
              setRefused(null);
              setNeedsName(false);
              setStep({ kind: "email" });
            }}
          >
            {t("portal.signIn.otherEmail")}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      <h1 className="font-heading text-2xl font-semibold">{t("portal.signIn.title")}</h1>
      <p>{t("portal.signIn.intro")}</p>
      <noscript>
        <Callout tone="warning">{t("portal.signIn.noScript")}</Callout>
      </noscript>
      {refusal}
      <form onSubmit={(event) => submit(event, () => askForLink(false))} className="flex flex-col gap-3">
        <Field id={`${id}-email`} label={t("portal.signIn.email")} type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required invalid={invalid("email")} errorId={errorId} />
        <button type="submit" className={SUBMIT} aria-disabled={working || undefined}>
          {working ? t("portal.signIn.working") : t("portal.signIn.send")}
        </button>
      </form>
    </section>
  );
}
