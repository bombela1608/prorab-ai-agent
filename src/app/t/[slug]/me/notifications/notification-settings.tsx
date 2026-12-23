"use client";

import { useState, useSyncExternalStore } from "react";
import { NotificationPreferenceSetDocument, type NotificationChannel } from "@/generated/graphql/staff";
import { goToSignIn, newKey, useRunChange } from "@/ui/data/client";
import { describeFailure, type Outcome } from "@/ui/data/outcome";
import { setWaitingSound, waitingSoundOn } from "@/ui/data/waiting-sound";
import { EmptyState } from "@/ui/empty-state";
import { hasMessage, t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { useToast } from "@/ui/toast";

// The page of notification settings (PILOT-F9): each topic of the person on the page and by email, saved at each switch.

export interface Preference {
  topic: string;
  channels: readonly NotificationChannel[];
}

/** The channels staff choose, in the order of the columns. SMS and push are not offered in the pilot. */
const COLUMNS = [
  { channel: "IN_APP", label: "notifications.inApp" },
  { channel: "EMAIL", label: "notifications.emailChannel" },
] as const satisfies readonly { channel: NotificationChannel; label: string }[];

/** The topic that names conversations waiting for a person; with it the sound is offered. */
const WAITING_TOPIC = "conversation_waiting";

const topicText = (topic: string) => {
  const key = `notifications.topics.${topic}`;
  return hasMessage(key) ? t(key) : topic;
};

/** A switch that saves at once, used by the notification settings and the reminders of Settings → Channels. */
export function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="inline-flex min-h-control-touch lg:min-h-control cursor-pointer items-center gap-3">
      <input type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(event) => onChange(event.target.checked)} aria-label={label} />
      <span aria-hidden className="relative h-6 w-11 shrink-0 rounded-full bg-border-input transition-colors peer-checked:bg-brand peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-surface after:transition-transform peer-checked:after:translate-x-5" />
    </label>
  );
}

const noChanges = () => () => {};
const onServer = () => false;

/**
 * The topics with a switch for each channel. A switch shows its new state at once and saves; a refused save puts it back
 * and says why. `save` returns the outcome of `notificationPreferenceSet`.
 */
export function NotificationSettings({ initial, save }: { initial: readonly Preference[]; save: (topic: string, channels: NotificationChannel[]) => Promise<Outcome<unknown>> }) {
  const toast = useToast();
  const [preferences, setPreferences] = useState(initial);
  const storedSound = useSyncExternalStore(noChanges, waitingSoundOn, onServer);
  const [sound, setSound] = useState<boolean | null>(null);
  const soundOn = sound ?? storedSound;

  const change = async (topic: string, channel: NotificationChannel, on: boolean) => {
    const before = preferences.find((entry) => entry.topic === topic)?.channels ?? [];
    const channels = COLUMNS.map((column) => column.channel).filter((entry) => (entry === channel ? on : before.includes(entry)));
    setPreferences((current) => current.map((entry) => (entry.topic === topic ? { ...entry, channels } : entry)));
    const outcome = await save(topic, channels);
    if (outcome.kind === "ok") return toast({ message: t("notifications.saved") });
    setPreferences((current) => current.map((entry) => (entry.topic === topic ? { ...entry, channels: before } : entry)));
    const failure = describeFailure(outcome);
    if (failure.kind === "signIn") return goToSignIn();
    toast({ tone: "danger", message: failure.kind === "message" ? failure.text : t("errors.unknown") });
  };

  return (
    <>
      <PageHeader title={t("notifications.pageTitle")} description={t("notifications.pageIntro")} />
      {preferences.length === 0 ? (
        <EmptyState title={t("notifications.noTopics")} />
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <table className="w-full text-left text-base">
            <thead className="border-b border-border text-sm text-text-muted">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  {t("notifications.topicColumn")}
                </th>
                {COLUMNS.map((column) => (
                  <th key={column.channel} scope="col" className="w-32 px-4 py-3 font-medium">
                    {t(column.label)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {preferences.map((preference) => (
                <tr key={preference.topic} className="border-b border-border last:border-b-0">
                  <th scope="row" className="px-4 py-2 font-normal">
                    {topicText(preference.topic)}
                  </th>
                  {COLUMNS.map((column) => (
                    <td key={column.channel} className="px-4 py-2">
                      <Switch
                        label={t("notifications.switchLabel", { topic: topicText(preference.topic), channel: t(column.label) })}
                        checked={preference.channels.includes(column.channel)}
                        onChange={(on) => void change(preference.topic, column.channel, on)}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {preferences.some((entry) => entry.topic === WAITING_TOPIC) && (
        <div className="mt-6 flex items-start justify-between gap-4 rounded-card border border-border bg-surface p-4">
          <div>
            <p className="font-medium">{t("notifications.sound")}</p>
            <p className="text-sm text-text-muted">{t("notifications.soundHint")}</p>
          </div>
          <Switch label={t("notifications.sound")} checked={soundOn} onChange={(on) => setSound(setWaitingSound(on))} />
        </div>
      )}
    </>
  );
}

/** The page with the real `notificationPreferenceSet`. */
export function NotificationSettingsView({ initial }: { initial: readonly Preference[] }) {
  const runChange = useRunChange();
  return <NotificationSettings initial={initial} save={(topic, channels) => runChange(NotificationPreferenceSetDocument, { topic, channels }, "notificationPreferenceSet", newKey())} />;
}
