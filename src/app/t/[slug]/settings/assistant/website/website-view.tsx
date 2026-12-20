"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { WebsiteChatSaveDocument, type WebsiteChatQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { embedCode, GREETING_MAX, isColor, originsOf, seenState, wrongOrigin } from "./website-parts";

// The chat on the company's website (PILOT-F3.3): the websites that may show it, its greeting and color, and the line
// of code with Copy and whether the chat was seen on a website in the last day.

export type Widget = WebsiteChatQuery["channels"][number];

const schema = z.object({
  name: z.string().trim().min(1, t("errors.required")).max(200),
  websites: z.string().superRefine((value, issues) => {
    const wrong = wrongOrigin(value);
    if (wrong) issues.addIssue({ code: "custom", message: t("website.wrongWebsite", { website: wrong }) });
  }),
  greeting: z.string().max(GREETING_MAX, t("website.greetingTooLong", { max: String(GREETING_MAX) })),
  color: z.string().refine((value) => isColor(value), t("website.wrongColor")),
});

type Values = z.infer<typeof schema>;

const valuesOf = (widget: Widget | null, companyName: string, defaultColor: string): Values => ({
  name: widget?.name ?? companyName,
  websites: (widget?.allowedOrigins ?? []).join("\n"),
  greeting: widget?.greeting ?? "",
  color: widget?.color ?? defaultColor,
});

/** The line of code with Copy, and whether the chat was seen on a website lately, in words. */
export function WebsiteCode({ code, seen }: { code: string; seen: { seen: boolean; text: string } }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      toast({ tone: "success", message: t("website.copied") });
    } catch {
      toast({ tone: "danger", message: t("website.copyFailed") });
    }
  };
  return (
    <section aria-labelledby="website-code" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4 sm:p-6">
      <h2 id="website-code" className="text-lg font-semibold text-text">
        {t("website.codeTitle")}
      </h2>
      <p className="text-sm text-text-muted">{t("website.codeHint")}</p>
      <pre className="overflow-x-auto rounded-control border border-border bg-surface-muted p-3 text-sm whitespace-pre-wrap break-all text-text">
        <code>{code}</code>
      </pre>
      <div>
        <Button onClick={copy}>{copied ? t("website.copiedButton") : t("website.copy")}</Button>
      </div>
      <Callout tone={seen.seen ? "success" : "warning"} title={seen.seen ? t("website.seenTitle") : t("website.notSeenTitle")}>
        {seen.text}
      </Callout>
    </section>
  );
}

export function WebsiteView({
  widget,
  companyName,
  timeZone,
  widgetOrigin,
  defaultColor,
  canManage,
  now,
}: {
  widget: Widget | null;
  companyName: string;
  timeZone: string;
  widgetOrigin: string;
  defaultColor: string;
  canManage: boolean;
  now: number;
}) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  const defaults = useMemo(() => valuesOf(widget, companyName, defaultColor), [widget, companyName, defaultColor]);
  const submit = useCallback(
    (values: Values, attempt: Attempt) =>
      run(
        WebsiteChatSaveDocument,
        {
          id: widget?.id ?? null,
          version: widget?.version ?? null,
          input: { name: values.name.trim(), allowedOrigins: originsOf(values.websites), greeting: values.greeting.trim() || null, color: values.color },
        },
        "widgetSave",
        attempt.key,
      ),
    [run, widget],
  );

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <section aria-labelledby="website-settings" className="rounded-card border border-border bg-surface p-4 sm:p-6">
        <h2 id="website-settings" className="mb-4 text-lg font-semibold text-text">
          {t("website.settingsTitle")}
        </h2>
        {canManage ? (
          <Form
            id="website-chat"
            schema={schema}
            defaultValues={defaults}
            submit={submit}
            versionOf={(current) => (current as Widget | null)?.version ?? 0}
            toValues={(current) => valuesOf(current as Widget, companyName, defaultColor)}
            onReload={() => router.refresh()}
            onSaved={() => {
              toast({ tone: "success", message: t("website.saved") });
              router.refresh();
            }}
          >
            <TextField name="name" label={t("website.name")} hint={t("website.nameHint")} autoComplete="off" required />
            <TextField name="websites" label={t("website.websites")} hint={t("website.websitesHint")} multiline autoComplete="off" />
            <TextField name="greeting" label={t("website.greeting")} hint={t("website.greetingHint")} multiline />
            <TextField name="color" label={t("website.color")} hint={t("website.colorHint")} autoComplete="off" required />
          </Form>
        ) : (
          <p className="text-sm text-text-muted">{t("website.readOnly")}</p>
        )}
      </section>
      {widget?.publicKey ? (
        <WebsiteCode code={embedCode(widgetOrigin, widget.publicKey)} seen={seenState(widget.lastSeenAt, now, timeZone)} />
      ) : (
        <Callout tone="info" title={t("website.noCodeTitle")}>
          {t("website.noCode")}
        </Callout>
      )}
    </div>
  );
}
