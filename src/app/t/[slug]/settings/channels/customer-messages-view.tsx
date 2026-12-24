"use client";

import { useState } from "react";
import { ReminderSetDocument } from "@/generated/graphql/staff";
import { Callout } from "@/ui/callout";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { describeFailure } from "@/ui/data/outcome";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { Switch } from "../../me/notifications/notification-settings";
import { CUSTOMER_MESSAGE_SETTINGS, type CustomerMessageKind } from "./customer-messages";

/**
 * Customer messages: one switch for all emails and texts to customers, and one for receipts of payments. Each says that
 * turning it on reaches real customers. A switch saves at once through tenantSettingSet; a refused save puts it back
 * and says why. Only the owner may switch; others read whether each is on.
 */
export function CustomerMessages({ initial, canDecide }: { initial: readonly { kind: CustomerMessageKind; on: boolean }[]; canDecide: boolean }) {
  const run = useRunChange();
  const toast = useToast();
  const [switches, setSwitches] = useState(initial);
  if (switches.length === 0) return null;

  const set = (kind: CustomerMessageKind, on: boolean) => setSwitches((current) => current.map((entry) => (entry.kind === kind ? { ...entry, on } : entry)));
  const change = async (kind: CustomerMessageKind, on: boolean) => {
    set(kind, on);
    const outcome = await run(ReminderSetDocument, { key: CUSTOMER_MESSAGE_SETTINGS[kind], value: on }, "tenantSettingSet", newKey());
    if (outcome.kind === "ok") return toast({ message: t(on ? "customerMessages.turnedOn" : "customerMessages.turnedOff", { name: t(`customerMessages.${kind}.title`) }) });
    set(kind, !on);
    const failure = describeFailure(outcome);
    if (failure.kind === "signIn") return goToSignIn();
    toast({ tone: "danger", message: failure.kind === "message" ? failure.text : t("errors.unknown") });
  };

  return (
    <section aria-labelledby="customer-messages" className="mb-8 flex max-w-3xl flex-col gap-3">
      <h2 id="customer-messages" className="text-lg font-semibold">
        {t("customerMessages.title")}
      </h2>
      <p className="text-text-muted">{t("customerMessages.intro")}</p>
      {!canDecide && <p className="text-sm text-text-muted">{t("customerMessages.ownerOnly")}</p>}
      {switches.map(({ kind, on }) => {
        const name = t(`customerMessages.${kind}.title`);
        return (
          <article key={kind} aria-labelledby={`customer-messages-${kind}`} className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id={`customer-messages-${kind}`} className="font-semibold">
                  {name}
                </h3>
                <p className="text-sm text-text-muted">{t(`customerMessages.${kind}.what`)}</p>
              </div>
              {canDecide ? (
                <Switch label={name} checked={on} onChange={(next) => void change(kind, next)} />
              ) : (
                <p className="text-sm">{t(on ? "channels.on" : "channels.off", { name })}</p>
              )}
            </div>
            <Callout tone={on ? "info" : "warning"}>{t(on ? `customerMessages.${kind}.onNote` : `customerMessages.${kind}.offNote`)}</Callout>
          </article>
        );
      })}
    </section>
  );
}
