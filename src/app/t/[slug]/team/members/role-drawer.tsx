"use client";

import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { MemberRoleSetDocument } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { Drawer } from "@/ui/drawer";
import { SelectField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";
import { chosenLocations, LocationBoxes, RoleHint } from "./invite-drawer";
import type { Choices, Member } from "./members-shared";

const schema = z.object({
  roleId: z.string().min(1, t("errors.required")),
  locations: z.record(z.string(), z.boolean()),
});

type Values = z.infer<typeof schema>;

const toValues = (member: Member): Values => ({ roleId: member.role.id, locations: Object.fromEntries(member.locations.map((location) => [location.id, true])) });

/** Gives a member another role, and limits them to locations or not. */
export function RoleDrawer({ member, choices, onClose, onSaved }: { member: Member; choices: Choices; onClose: () => void; onSaved: (member: Member) => void }) {
  const run = useRunChange();
  const [dirty, setDirty] = useState(false);
  const defaults = useMemo(() => toValues(member), [member]);
  const submit = useCallback(
    (values: Values, attempt: { key: string; version: number | null | undefined }) => {
      const locationIds = chosenLocations(values.locations);
      return run(MemberRoleSetDocument, { id: member.id, roleId: values.roleId, locationIds: locationIds.length > 0 ? locationIds : null, version: attempt.version }, "memberRoleSet", attempt.key);
    },
    [run, member.id],
  );
  return (
    <Drawer open onClose={onClose} dirty={dirty} title={t("members.changeRoleTitle", { name: member.name })}>
      <Form
        id={`role-${member.id}`}
        schema={schema}
        defaultValues={defaults}
        version={member.version}
        submit={submit}
        toValues={(current) => toValues(current as Member)}
        onDirtyChange={setDirty}
        onSaved={(saved) => onSaved(saved as Member)}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <SelectField name="roleId" label={t("members.role")} options={choices.roles.map((role) => ({ value: role.id, label: role.name }))} required />
        <RoleHint choices={choices} />
        <LocationBoxes choices={choices} />
      </Form>
    </Drawer>
  );
}
