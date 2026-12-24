"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { z } from "zod";
import { AssistantSaveDocument, type AssistantAgentFragment } from "@/generated/graphql/staff";
import { AGENT_NAME_MAX, INSTRUCTIONS_MAX } from "@/modules/ai/rules";
import { ActionButton } from "@/ui/action-button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import { SelectField, TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { ScheduleField, scheduleSchema } from "@/ui/schedule-field";
import { useToast } from "@/ui/toast";

/** The longest instructions, written as people read numbers, such as 2,000. */
const INSTRUCTIONS_MAX_TEXT = INSTRUCTIONS_MAX.toLocaleString("en-US");
import { assistantValues, HOURS_MODES, operatingHoursOf, TONES, type AssistantValues } from "./assistant-parts";

// The AI assistant of the company (PILOT-F3.2): on or off in one click, and its name, tone, hours and instructions.

export type Agent = AssistantAgentFragment;

const schema = z
  .object({
    name: z.string().trim().min(1, t("errors.required")).max(AGENT_NAME_MAX, t("errors.tooLongMax", { max: AGENT_NAME_MAX })),
    tone: z.enum(TONES),
    mode: z.enum(HOURS_MODES),
    // Checked only in the mode "own" below: hidden hours must not stop a save.
    hours: z.custom<AssistantValues["hours"]>(),
    instructions: z.string().max(INSTRUCTIONS_MAX, t("assistant.instructionsTooLong", { max: INSTRUCTIONS_MAX_TEXT })),
  })
  .superRefine((values, issues) => {
    if (values.mode !== "own") return;
    const hours = scheduleSchema.safeParse(values.hours);
    for (const issue of hours.error?.issues ?? []) issues.addIssue({ code: "custom", path: ["hours", ...issue.path], message: issue.message });
  }) as z.ZodType<AssistantValues, AssistantValues>;

/** The own hours, shown only when they are chosen. */
function OwnHours() {
  const { control } = useFormContext<AssistantValues>();
  const mode = useWatch({ control, name: "mode" });
  return mode === "own" ? <ScheduleField name="hours" label={t("assistant.ownHours")} hint={t("assistant.ownHoursHint")} /> : null;
}

/**
 * On or off, with one click and no question (PILOT-F3, done when 1). Turned off, the page says how many conversations
 * that AI answers go to people.
 */
function Switch({ agent, running, canManage, onChanged }: { agent: Agent; running: number | null; canManage: boolean; onChanged: (agent: Agent) => void }) {
  const run = useRunChange();
  const [turnedOff, setTurnedOff] = useState(false);
  const toggle = (key: string) => run(AssistantSaveDocument, { id: agent.id, version: agent.version, input: { enabled: !agent.enabled } }, "aiAgentSave", key);
  return (
    <section aria-labelledby="assistant-switch" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="assistant-switch" className="text-lg font-semibold text-text">
            {agent.enabled ? t("assistant.onTitle") : t("assistant.offTitle")}
          </h2>
          <p className="text-sm text-text-muted">{agent.enabled ? t("assistant.onText") : t("assistant.offText")}</p>
        </div>
        {canManage && (
          <ActionButton
            tone={agent.enabled ? "secondary" : "primary"}
            run={toggle}
            onDone={(record) => {
              const saved = record as Agent;
              setTurnedOff(!saved.enabled);
              onChanged(saved);
            }}
          >
            {agent.enabled ? t("assistant.turnOff") : t("assistant.turnOn")}
          </ActionButton>
        )}
      </div>
      {turnedOff && !agent.enabled && (
        <Callout tone="info" live>
          {running === null || running === 0 ? t("assistant.turnedOff") : running === 1 ? t("assistant.turnedOffRunningOne") : t("assistant.turnedOffRunning", { count: running })}
        </Callout>
      )}
      {agent.enabled && running !== null && running > 0 && <p className="text-sm text-text-muted">{running === 1 ? t("assistant.runningOne") : t("assistant.running", { count: running })}</p>}
    </section>
  );
}

export function AssistantView({ agent: loaded, running, canManage, links }: { agent: Agent; running: number | null; canManage: boolean; links: { knowledge: string; website: string } }) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  // The switch saves at once; the form then sends the new version.
  const [agent, setAgent] = useState(loaded);
  const defaults = useMemo(() => assistantValues(agent), [agent]);
  const submit = useCallback(
    (values: AssistantValues, attempt: Attempt) =>
      run(
        AssistantSaveDocument,
        {
          id: agent.id,
          version: agent.version,
          input: { name: values.name.trim(), tone: values.tone, operatingHours: operatingHoursOf(values), instructions: values.instructions.trim() || null },
        },
        "aiAgentSave",
        attempt.key,
      ),
    [run, agent.id, agent.version],
  );

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <Switch agent={agent} running={running} canManage={canManage} onChanged={setAgent} />
      <section aria-labelledby="assistant-settings" className="rounded-card border border-border bg-surface p-4 sm:p-6">
        <h2 id="assistant-settings" className="mb-4 text-lg font-semibold text-text">
          {t("assistant.settingsTitle")}
        </h2>
        {canManage ? (
          <Form
            id="assistant"
            schema={schema}
            defaultValues={defaults}
            submit={submit}
            toValues={(current) => assistantValues(current as Agent)}
            onReload={() => router.refresh()}
            onSaved={(record) => {
              setAgent(record as Agent);
              toast({ tone: "success", message: t("assistant.saved") });
              router.refresh();
            }}
          >
            <TextField name="name" label={t("assistant.name")} hint={t("assistant.nameHint")} autoComplete="off" required />
            <SelectField name="tone" label={t("assistant.tone")} options={TONES.map((tone) => ({ value: tone, label: t(`assistant.tones.${tone}`) }))} required />
            <SelectField name="mode" label={t("assistant.hours")} hint={t("assistant.hoursHint")} options={HOURS_MODES.map((mode) => ({ value: mode, label: t(`assistant.modes.${mode}`) }))} required />
            <OwnHours />
            <TextField name="instructions" label={t("assistant.instructions")} hint={t("assistant.instructionsHint", { max: INSTRUCTIONS_MAX_TEXT })} multiline />
          </Form>
        ) : (
          <p className="text-sm text-text-muted">{t("assistant.readOnly")}</p>
        )}
      </section>
      <p className="text-base text-text-muted">
        {t("assistant.more")}{" "}
        <Link href={links.knowledge} className="font-medium text-brand underline">
          {t("assistant.knowledgeLink")}
        </Link>
        {" · "}
        <Link href={links.website} className="font-medium text-brand underline">
          {t("assistant.websiteLink")}
        </Link>
      </p>
    </div>
  );
}
