"use client";

import { useState } from "react";
import { ReminderSetDocument } from "@/generated/graphql/staff";
import { REMINDER_SETTINGS } from "@/modules/company/settings";
import { Callout } from "@/ui/callout";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { Switch } from "../../me/notifications/notification-settings";
import { examplesOf, REMINDER_KINDS, type ReminderKind, type Senders } from "./channels-model";

/**
 * Settings → Channels (PILOT-F7, Messages): the number and mailbox with where the registration stands, and the reminders
 * of visits and invoices with their times and an example in both languages. A switch saves at once; a refused save puts
 * it back and says why. Only a person with tenant.manage may switch.
 */
export function ChannelsView({ senders, reminders: initial, company, canManage }: { senders: Senders; reminders: Record<ReminderKind, boolean>; company: string; canManage: boolean }) {
  const run = useRunChange();
  const toast = useToast();
  const [reminders, setReminders] = useState(initial);

  const change = async (kind: ReminderKind, on: boolean) => {
    setReminders((current) => ({ ...current, [kind]: on }));
    const outcome = await run(ReminderSetDocument, { key: REMINDER_SETTINGS[kind], value: on }, "tenantSettingSet", newKey());
    if (outcome.kind === "ok") return toast({ message: t("channels.saved") });
    setReminders((current) => ({ ...current, [kind]: !on }));
    const failure = describeFailure(outcome);
    if (failure.kind === "signIn") return goToSignIn();
    toast({ tone: "danger", message: failure.kind === "message" ? failure.text : t("errors.unknown") });
  };

  return (
    <div className="flex max-w-3xl flex-col gap-8">
      <section aria-labelledby="channels-senders" className="flex flex-col gap-3">
        <h2 id="channels-senders" className="text-lg font-semibold">
          {t("channels.senders")}
        </h2>
        <dl className="grid gap-3 rounded-card border border-border bg-surface p-4 sm:grid-cols-[8rem_1fr]">
          <dt className="font-medium">{t("channels.sms")}</dt>
          <dd>
            {senders.sms ? (
              <>
                <p>{senders.sms.address}</p>
                <p className="text-sm text-text-muted">{senders.sms.status}</p>
                {senders.sms.missing && <p className="text-sm text-text-muted">{senders.sms.missing}</p>}
              </>
            ) : (
              <p className="text-text-muted">{t("channels.noNumber")}</p>
            )}
          </dd>
          <dt className="font-medium">{t("channels.email")}</dt>
          <dd>{senders.email ? <p>{senders.email.address}</p> : <p className="text-text-muted">{t("channels.noMailbox")}</p>}</dd>
        </dl>
        {senders.byEmail && <Callout>{t("channels.byEmail")}</Callout>}
      </section>
      <section aria-labelledby="channels-reminders" className="flex flex-col gap-3">
        <h2 id="channels-reminders" className="text-lg font-semibold">
          {t("channels.reminders")}
        </h2>
        <p className="text-text-muted">{t("channels.remindersIntro")}</p>
        {!canManage && <p className="text-sm text-text-muted">{t("channels.readOnly")}</p>}
        {REMINDER_KINDS.map((kind) => {
          const name = t(`channels.${kind}`);
          return (
            <article key={kind} aria-labelledby={`reminder-${kind}`} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 id={`reminder-${kind}`} className="font-semibold">
                    {name}
                  </h3>
                  <p className="text-sm text-text-muted">{t(`channels.${kind}When`)}</p>
                </div>
                {canManage ? (
                  <Switch label={name} checked={reminders[kind]} onChange={(on) => void change(kind, on)} />
                ) : (
                  <p className="text-sm">{t(reminders[kind] ? "channels.on" : "channels.off", { name })}</p>
                )}
              </div>
              {examplesOf(kind, company).map((example) => (
                <figure key={example.language} className="rounded-control bg-surface-muted p-3">
                  <figcaption className="mb-1 text-sm text-text-muted">{t("channels.example", { language: example.language })}</figcaption>
                  <blockquote>{example.text}</blockquote>
                </figure>
              ))}
            </article>
          );
        })}
      </section>
    </div>
  );
}
