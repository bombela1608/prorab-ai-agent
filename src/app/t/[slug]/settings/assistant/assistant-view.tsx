"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { z } from "zod";
import { AssistantSaveDocument, AssistantTryDocument, type AssistantAgentFragment } from "@/generated/graphql/staff";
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
import { assistantValues, HOURS_MODES, operatingHoursOf, readinessOf, TONES, type AssistantValues, type ReadinessFacts, type ReadinessItem } from "./assistant-parts";
import { AssistantResults } from "./results";
import type { AiResultNumbers } from "./results-parts";
import { TestChat } from "./test-chat";
import type { TryAnswer, TrySend } from "./test-chat-parts";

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

/** Reports the values of the form on each change, so the test chat outside the form uses them before saving. */
function FormValues({ onValues }: { onValues: (values: AssistantValues) => void }) {
  const { control } = useFormContext<AssistantValues>();
  const values = useWatch({ control }) as AssistantValues;
  useEffect(() => onValues(values), [values, onValues]);
  return null;
}

/** The settings as aiAgentSave and aiAgentTry take them. */
const agentInputOf = (values: AssistantValues) => ({ name: values.name.trim(), tone: values.tone, operatingHours: operatingHoursOf(values), instructions: values.instructions.trim() || null });

export type Links = { knowledge: string; website: string; services: string; locations: string };

/** Where each item of the list is fixed. */
const ITEM_LINKS: Record<ReadinessItem["key"], keyof Links> = { prices: "services", places: "services", hours: "locations", knowledge: "knowledge" };

/** The text of an item: what is done, or what is missing. */
function itemText(item: ReadinessItem): string {
  if (item.done) return t(`assistant.ready.${item.key}.done`, item.values);
  if (item.key === "prices" && Number(item.values.count) > 0) {
    return Number(item.values.more) > 0 ? t("assistant.ready.prices.unpricedMore", item.values) : t("assistant.ready.prices.unpriced", item.values);
  }
  return t(`assistant.ready.${item.key}.missing`, item.values);
}

/** The list before AI is switched on (PILOT-F3.4): what AI needs to answer well, each with the page that fixes it. */
function Readiness({ items, links }: { items: ReadinessItem[]; links: Links }) {
  return (
    <section aria-labelledby="assistant-ready" className="flex flex-col gap-3 rounded-card border border-border bg-surface p-4 sm:p-6">
      <div>
        <h2 id="assistant-ready" className="text-lg font-semibold text-text">
          {t("assistant.ready.title")}
        </h2>
        <p className="text-sm text-text-muted">{t("assistant.ready.text")}</p>
      </div>
      <ul className="flex flex-col gap-3">
        {items.map((item) => (
          <li key={item.key} className="flex gap-3">
            {item.done ? <CircleCheck aria-hidden size={20} className="mt-0.5 shrink-0 text-success" /> : <CircleAlert aria-hidden size={20} className="mt-0.5 shrink-0 text-warning" />}
            <div className="flex flex-col gap-0.5">
              <span className="text-base font-medium text-text">
                <span className="sr-only">{item.done ? t("assistant.ready.doneLabel") : t("assistant.ready.missingLabel")} </span>
                {t(`assistant.ready.${item.key}.title`)}
              </span>
              <span className="text-sm text-text-muted">{itemText(item)}</span>
              {!item.done && (
                <Link href={links[ITEM_LINKS[item.key]]} className="text-sm font-medium text-brand underline">
                  {t(`assistant.ready.${item.key}.link`)}
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * On or off, with one click and no question (PILOT-F3, done when 1). Turned off, the page says how many conversations
 * that AI answers go to people. Turning on while the list misses something asks first, and names what is missing.
 */
function Switch({
  agent,
  running,
  canManage,
  missing,
  onChanged,
}: {
  agent: Agent;
  running: number | null;
  canManage: boolean;
  missing: ReadinessItem[];
  onChanged: (agent: Agent) => void;
}) {
  const run = useRunChange();
  const warn = !agent.enabled && missing.length > 0;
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
            confirm={
              warn
                ? {
                    title: t("assistant.ready.confirmTitle"),
                    // The dialog shows its consequence in one paragraph, so the items are one sentence.
                    consequence: t("assistant.ready.confirmText", { items: missing.map((item) => t(`assistant.ready.${item.key}.title`).toLowerCase()).join(", ") }),
                    confirmLabel: t("assistant.ready.confirmLabel"),
                  }
                : undefined
            }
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

export function AssistantView({
  agent: loaded,
  running,
  results,
  readiness,
  canManage,
  links,
  timeZone,
}: {
  agent: Agent;
  running: number | null;
  /** The results of the last 7 days. */
  results: AiResultNumbers;
  /** What the list before switching on needs; null while AI was on when the page loaded. */
  readiness: ReadinessFacts | null;
  canManage: boolean;
  links: Links;
  /** The time zone of the company, for the card of the test chat. */
  timeZone: string;
}) {
  const run = useRunChange();
  const router = useRouter();
  const toast = useToast();
  // The switch saves at once; the form then sends the new version.
  const [agent, setAgent] = useState(loaded);
  const defaults = useMemo(() => assistantValues(agent), [agent]);
  // The saved instructions count as knowledge, so the list follows a save of the form.
  const items = useMemo(() => (readiness ? readinessOf(readiness, agent.instructions ?? null) : []), [readiness, agent.instructions]);
  const missing = items.filter((item) => !item.done);
  const submit = useCallback(
    (values: AssistantValues, attempt: Attempt) =>
      run(
        AssistantSaveDocument,
        {
          id: agent.id,
          version: agent.version,
          input: agentInputOf(values),
        },
        "aiAgentSave",
        attempt.key,
      ),
    [run, agent.id, agent.version],
  );
  const formValues = useRef<AssistantValues>(defaults);
  const keepValues = useCallback((values: AssistantValues) => {
    formValues.current = values;
  }, []);
  const tryChat = useCallback<TrySend>(
    async (messages) => {
      const outcome = await run(AssistantTryDocument, { id: agent.id, input: agentInputOf(formValues.current), messages }, "aiAgentTry", crypto.randomUUID());
      return outcome.kind === "ok" && outcome.value ? { ok: true, answer: outcome.value as TryAnswer } : { ok: false };
    },
    [run, agent.id],
  );

  return (
    <div className="flex max-w-2xl flex-col gap-8">
      <Switch agent={agent} running={running} canManage={canManage} missing={missing} onChanged={setAgent} />
      {!agent.enabled && missing.length > 0 && <Readiness items={items} links={links} />}
      <AssistantResults results={results} />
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
            <FormValues onValues={keepValues} />
          </Form>
        ) : (
          <p className="text-sm text-text-muted">{t("assistant.readOnly")}</p>
        )}
      </section>
      {canManage && <TestChat send={tryChat} timeZone={timeZone} />}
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
