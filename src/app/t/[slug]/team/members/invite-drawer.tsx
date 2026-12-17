"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { MemberInviteDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { Callout } from "@/ui/callout";
import { useRunChange } from "@/ui/data/client";
import type { Outcome } from "@/ui/data/outcome";
import { Drawer } from "@/ui/drawer";
import { CheckboxField, SelectField, TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { NEW_INVITATION } from "./member-paths";
import { roleSentence, type Choices, type Member } from "./members-shared";

/** The role a new invitation suggests: most people who are invited do the work. */
const SUGGESTED_ROLE_KEY = "specialist";

const schema = z.object({
  email: z.string().trim().min(1, t("errors.required")).email(t("errors.invalid")),
  roleId: z.string().min(1, t("errors.required")),
  employeeId: z.string(),
  locations: z.record(z.string(), z.boolean()),
});

type Values = z.infer<typeof schema>;

/** The open locations of the company. The invitation asks for them only if there are several. */
export function openLocations(choices: Choices) {
  return choices.locations.nodes.filter((location) => !location.archivedAt);
}

/** The ids of the ticked locations. None means every location. */
export const chosenLocations = (locations: Record<string, boolean>) => Object.keys(locations).filter((id) => locations[id]);

/** The sentence of the chosen role, below the role field. */
export function RoleHint({ choices }: { choices: Choices }) {
  const roleId = useWatch({ name: "roleId" }) as string;
  const role = choices.roles.find((candidate) => candidate.id === roleId);
  return role ? <p className="-mt-2 text-sm text-text-muted">{roleSentence(role.key, role.name)}</p> : null;
}

/** A box per open location, when there are several. */
export function LocationBoxes({ choices }: { choices: Choices }) {
  const locations = openLocations(choices);
  if (locations.length < 2) return null;
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-medium">{t("members.locations")}</legend>
      <p className="text-sm text-text-muted">{t("members.locationsHint")}</p>
      {locations.map((location) => (
        <CheckboxField key={location.id} name={`locations.${location.id}`} label={location.name} plainLabel={location.name} />
      ))}
    </fieldset>
  );
}

/**
 * Invites a person: email, role with its sentence, and if wanted an employee without a login and the locations.
 * An email that is already invited or a member is named with a link to the person.
 */
export function InviteDrawer({
  employeeId,
  choices,
  searchHref,
  onClose,
  onSaved,
}: {
  /** `new`, or the employee to invite, as the employees page links it. */
  employeeId: string;
  choices: Choices;
  searchHref: (email: string) => string;
  onClose: () => void;
  onSaved: (member: Member) => void;
}) {
  const run = useRunChange();
  const [dirty, setDirty] = useState(false);
  const [taken, setTaken] = useState<string | null>(null);
  const free = choices.employees.nodes.filter((employee) => !employee.membership || employee.membership.status === "REMOVED");
  const defaults = useMemo<Values>(
    () => ({
      email: "",
      roleId: choices.roles.find((role) => role.key === SUGGESTED_ROLE_KEY)?.id ?? choices.roles[0]?.id ?? "",
      employeeId: employeeId !== NEW_INVITATION && free.some((employee) => employee.id === employeeId) ? employeeId : "",
      locations: {},
    }),
    [choices.roles, employeeId, free],
  );

  const submit = useCallback(
    async (values: Values, attempt: { key: string }): Promise<Outcome<unknown>> => {
      setTaken(null);
      const locationIds = chosenLocations(values.locations);
      const outcome = await run(
        MemberInviteDocument,
        { email: values.email.trim(), roleId: values.roleId, employeeId: values.employeeId || null, locationIds: locationIds.length > 0 ? locationIds : null },
        "memberInvite",
        attempt.key,
      );
      if (outcome.kind === "refused" && outcome.errors.some((error) => error.reason === "already_member")) setTaken(values.email.trim());
      return outcome;
    },
    [run],
  );

  return (
    <Drawer open onClose={onClose} dirty={dirty} title={t("members.inviteTitle")}>
      {taken && (
        <Callout tone="warning" className="mb-4" action={<Link href={searchHref(taken)} className="font-medium text-brand underline">{t("members.openPerson")}</Link>}>
          {t("members.alreadyMember")}
        </Callout>
      )}
      <Form
        id={`invite-${employeeId}`}
        schema={schema}
        defaultValues={defaults}
        submit={submit}
        onDirtyChange={setDirty}
        onSaved={(saved) => onSaved(saved as Member)}
        submitLabel={t("members.send")}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <TextField name="email" label={t("members.email")} type="email" inputMode="email" autoComplete="off" required />
        <SelectField name="roleId" label={t("members.role")} options={choices.roles.map((role) => ({ value: role.id, label: role.name }))} required />
        <RoleHint choices={choices} />
        <SelectField
          name="employeeId"
          label={t("members.employee")}
          hint={t("members.employeeHint")}
          emptyLabel={t("members.employeeNone")}
          options={free.map((employee) => ({ value: employee.id, label: employee.fullName }))}
        />
        <LocationBoxes choices={choices} />
      </Form>
    </Drawer>
  );
}
