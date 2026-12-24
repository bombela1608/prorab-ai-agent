"use client";

import { AlertCircle, Plus } from "lucide-react";
import { useId, useState, type KeyboardEvent } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { SkillSaveDocument, type SkillOptionFragment } from "@/generated/graphql/staff";
import { SKILL_NAME_MAX } from "@/modules/schedule/rules";
import { Button } from "@/ui/button";
import { ChecksField } from "@/ui/fields";
import { newKey, useRunChange } from "@/ui/data/client";
import { useReadOnlyReason } from "@/ui/data/shell";
import { describeFailure } from "@/ui/data/outcome";
import { t } from "@/ui/messages";

export type Skill = SkillOptionFragment;

/** A skill the service needs, as the form keeps it: the number of people is text until it is checked. */
export interface Need {
  skillId: string;
  quantity: string;
}

/** The number of people a newly chosen skill needs. */
export const PEOPLE_PER_SKILL = 1;

const byName = (a: Skill, b: Skill) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/**
 * Creates a skill from its name, without leaving the form it is in. Enter adds it too, without saving the form. Needs
 * catalog.manage; others only choose from the skills that exist.
 */
export function NewSkill({ onCreated }: { onCreated: (skill: Skill) => void }) {
  const id = useId();
  const run = useRunChange();
  const readOnly = useReadOnlyReason() ?? undefined;
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const add = async () => {
    const wanted = name.trim();
    if (!wanted) return setProblem(t("errors.required"));
    if (wanted.length > SKILL_NAME_MAX) return setProblem(t("errors.tooLongMax", { max: SKILL_NAME_MAX }));
    setPending(true);
    const outcome = await run(SkillSaveDocument, { name: wanted }, "skillSave", newKey());
    setPending(false);
    if (outcome.kind === "ok") {
      setName("");
      setProblem(null);
      onCreated(outcome.value as Skill);
      return;
    }
    const failure = describeFailure(outcome, new Set(["name"]));
    setProblem(failure.kind === "fields" ? failure.errors[0].text : failure.kind === "message" ? failure.text : t("errors.conflictTitle"));
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void add();
  };

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium text-text">
        {t("skills.newLabel")}
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id={id}
          value={name}
          onChange={(event) => setName(event.target.value)}
          onKeyDown={onKey}
          autoComplete="off"
          disabled={Boolean(readOnly)}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-error` : undefined}
          className="min-h-control min-w-0 flex-1 rounded-control border border-border-input bg-surface px-3 text-base"
        />
        <Button icon={<Plus aria-hidden size={16} />} pending={pending} disabledReason={readOnly} onClick={() => void add()}>
          {t("skills.add")}
        </Button>
      </div>
      {problem && (
        <p id={`${id}-error`} className="flex items-center gap-1 text-sm font-medium text-danger">
          <AlertCircle aria-hidden size={16} />
          {problem}
        </p>
      )}
    </div>
  );
}

/** The skills of an employee, inside a Form: the value of `name` is the list of skill ids. */
export function EmployeeSkillsField({ name, skills: loaded, canCreate }: { name: string; skills: readonly Skill[]; canCreate: boolean }) {
  const form = useFormContext();
  const [skills, setSkills] = useState(() => [...loaded].sort(byName));
  const created = (skill: Skill) => {
    setSkills((current) => [...current, skill].sort(byName));
    form.setValue(name, [...((form.getValues(name) as string[] | undefined) ?? []), skill.id], { shouldDirty: true });
  };
  return (
    <div className="flex flex-col gap-3">
      {skills.length > 0 ? (
        <ChecksField name={name} label={t("skills.employeeLabel")} hint={t("skills.employeeHint")} options={skills.map((skill) => ({ value: skill.id, label: skill.name }))} />
      ) : (
        <p className="text-sm text-text-muted">{t("skills.none")}</p>
      )}
      {canCreate && <NewSkill onCreated={created} />}
    </div>
  );
}

/** The skills a service needs, each with the number of people, inside a Form: the value of `name` is a list of Need. */
export function ServiceNeedsField({ name, skills: loaded, canCreate }: { name: string; skills: readonly Skill[]; canCreate: boolean }) {
  const id = useId();
  const form = useFormContext();
  const needs = (useWatch({ name }) as Need[] | undefined) ?? [];
  const [skills, setSkills] = useState(() => [...loaded].sort(byName));
  const errors = form.formState.errors[name] as unknown as ({ quantity?: { message?: string } } | undefined)[] | undefined;
  const set = (next: Need[]) => form.setValue(name, next, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
  const toggle = (skillId: string) =>
    set(needs.some((need) => need.skillId === skillId) ? needs.filter((need) => need.skillId !== skillId) : [...needs, { skillId, quantity: String(PEOPLE_PER_SKILL) }]);
  const people = (skillId: string, quantity: string) => set(needs.map((need) => (need.skillId === skillId ? { ...need, quantity } : need)));
  const created = (skill: Skill) => {
    setSkills((current) => [...current, skill].sort(byName));
    set([...needs, { skillId: skill.id, quantity: String(PEOPLE_PER_SKILL) }]);
  };

  return (
    <fieldset className="flex flex-col gap-1" aria-describedby={`${id}-hint`}>
      <legend className="mb-1 text-base font-medium text-text">
        {t("skills.serviceLabel")}
        <span className="ml-1 text-sm font-normal text-text-muted">({t("common.optional")})</span>
      </legend>
      {skills.length === 0 && <p className="text-sm text-text-muted">{t("skills.none")}</p>}
      {skills.map((skill) => {
        const index = needs.findIndex((need) => need.skillId === skill.id);
        const need = index >= 0 ? needs[index] : null;
        const problem = index >= 0 ? errors?.[index]?.quantity?.message : undefined;
        return (
          <div key={skill.id} className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <label className="flex min-h-control flex-1 items-center gap-3 text-base text-text">
              <input type="checkbox" className="size-5 shrink-0 accent-brand" checked={need !== null} onChange={() => toggle(skill.id)} />
              {skill.name}
            </label>
            {need && (
              <span className="flex items-center gap-2 text-sm text-text">
                <span aria-hidden>{t("skills.people")}</span>
                <input
                  value={need.quantity}
                  onChange={(event) => people(skill.id, event.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  aria-label={t("skills.peopleFor", { skill: skill.name })}
                  aria-invalid={problem ? true : undefined}
                  className="min-h-control w-16 rounded-control border border-border-input bg-surface px-2 text-base"
                />
              </span>
            )}
            {problem && (
              <p className="flex w-full items-center gap-1 text-sm font-medium text-danger">
                <AlertCircle aria-hidden size={16} />
                {problem}
              </p>
            )}
          </div>
        );
      })}
      <p id={`${id}-hint`} className="text-sm text-text-muted">
        {t("skills.serviceHint")}
      </p>
      {canCreate && <NewSkill onCreated={created} />}
    </fieldset>
  );
}
