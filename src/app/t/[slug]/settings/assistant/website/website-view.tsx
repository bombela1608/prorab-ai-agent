"use client";

import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { WidgetSaveDocument, type WebsiteWidgetFragment } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatMoment } from "@/ui/format";
import { t } from "@/ui/messages";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { onWebsitesField, seenRecently, websitesOf, widgetCode, wrongWebsite } from "./website-model";

const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const schema = z.object({
  name: z.string().trim().min(1, t("errors.required")),
  allowedOrigins: z.string().superRefine((value, issues) => {
    const line = wrongWebsite(value);
    if (line !== null) issues.addIssue({ code: "custom", message: t("website.wrongWebsite", { line }) });
  }),
  greeting: z.string(),
  color: z.string().refine((value) => value.trim() === "" || COLOR.test(value.trim()), t("website.wrongColor")),
});

type Values = z.infer<typeof schema>;

const valuesOf = (widget: WebsiteWidgetFragment | null): Values => ({
  name: widget?.name ?? t("website.defaultName"),
  allowedOrigins: (widget?.allowedOrigins ?? []).join("\n"),
  greeting: widget?.greeting ?? "",
  color: widget?.color ?? "",
});

/**
 * The settings of the website chat and its code. Those without channel.manage see the code and the check, not the form.
 * `now`: the time of the page, for the check of the last 24 hours; `zone`: the time zone of the company.
 */
export function WebsiteView({
  widget,
  canManage,
  widgetOrigin,
  defaultColor,
  zone,
  now,
}: {
  widget: WebsiteWidgetFragment | null;
  canManage: boolean;
  widgetOrigin: string;
  defaultColor: string;
  zone: string;
  now: number;
}) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  const defaults = useMemo(() => valuesOf(widget), [widget]);
  const submit = useCallback(
    async (values: Values, attempt: Attempt) => {
      const websites = websitesOf(values.allowedOrigins);
      const outcome = await run(
        WidgetSaveDocument,
        {
          id: widget?.id ?? null,
          input: { name: values.name.trim(), allowedOrigins: websites, greeting: values.greeting.trim() || null, color: values.color.trim() || null },
          version: attempt.version ?? widget?.version ?? null,
        },
        "widgetSave",
        attempt.key,
      );
      // The websites are one field, so a refused line is shown there.
      return outcome.kind === "refused" ? { ...outcome, errors: onWebsitesField(outcome.errors, websites, (line) => t("website.wrongWebsite", { line })) } : outcome;
    },
    [run, widget],
  );

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <WidgetCode widget={widget} widgetOrigin={widgetOrigin} zone={zone} now={now} />
      {canManage && (
        <section className="rounded-card border border-border bg-surface p-4 sm:p-6">
          <Form
            id="website-chat"
            schema={schema}
            defaultValues={defaults}
            version={widget?.version ?? null}
            toValues={(current) => valuesOf(current as WebsiteWidgetFragment)}
            versionOf={(current) => (current as WebsiteWidgetFragment).version}
            submit={submit}
            onSaved={() => {
              toast({ tone: "success", message: t("website.saved") });
              router.refresh();
            }}
          >
            <TextField name="name" label={t("website.name")} hint={t("website.nameHint")} autoComplete="off" required />
            <TextField name="allowedOrigins" label={t("website.websites")} hint={t("website.websitesHint")} multiline autoComplete="off" />
            <TextField name="greeting" label={t("website.greeting")} hint={t("website.greetingHint")} multiline />
            <TextField name="color" label={t("website.color")} hint={t("website.colorHint", { color: defaultColor })} autoComplete="off" />
          </Form>
        </section>
      )}
    </div>
  );
}

/** The code for the website with a Copy button, and whether the chat was seen on a website in the last 24 hours. */
export function WidgetCode({ widget, widgetOrigin, zone, now }: { widget: Pick<WebsiteWidgetFragment, "publicKey" | "lastSeenAt"> | null; widgetOrigin: string; zone: string; now: number }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const code = widget?.publicKey ? widgetCode(widgetOrigin, widget.publicKey) : null;
  const seen = seenRecently(widget?.lastSeenAt, now);
  const copy = async () => {
    if (!code) return;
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="website-code" className="text-lg font-semibold text-text">
          {t("website.codeTitle")}
        </h2>
        {code && <StatusBadge machine="widgetSeen" state={seen ? "SEEN" : "NOT_SEEN"} label={seen ? t("website.seen") : t("website.notSeen")} />}
      </div>
      {code ? (
        <>
          <p className="text-sm text-text-muted">{t("website.codeHint")}</p>
          <pre className="overflow-x-auto rounded-control border border-border bg-surface-muted p-3 text-sm whitespace-pre-wrap break-all text-text">
            <code>{code}</code>
          </pre>
          <div>
            <Button tone={copied ? "quiet" : "primary"} onClick={() => void copy()}>
              {t("website.copy")}
            </Button>
          </div>
          <p className="text-sm text-text-muted" aria-live="polite">
            {seen && widget?.lastSeenAt ? t("website.seenAt", { moment: formatMoment(widget.lastSeenAt, zone, undefined, now) }) : t("website.notSeenHint")}
          </p>
        </>
      ) : (
        <p className="text-sm text-text-muted">{t("website.noCode")}</p>
      )}
    </section>
  );
}
