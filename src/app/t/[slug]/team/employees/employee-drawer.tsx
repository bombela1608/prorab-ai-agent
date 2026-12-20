"use client";

import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import { EmployeeSaveDocument, type EmployeesQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { Drawer } from "@/ui/drawer";
import { TextField } from "@/ui/fields";
import { Form } from "@/ui/form";
import { t } from "@/ui/messages";

export type EmployeeRow = EmployeesQuery["employees"]["nodes"][number];

/** Longest name and position. See "Texts" in docs/milestones/README.md#values. */
const TEXT_MAX = 200;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const date = z.string().refine((value) => value === "" || ISO_DATE.test(value), t("errors.invalid"));

const schema = z.object({
  fullName: z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })),
  position: z.string().trim().max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })),
  hiredOn: date,
  leftOn: date,
});

type Values = z.infer<typeof schema>;

function toValues(employee: Pick<EmployeeRow, "fullName" | "position" | "hiredOn" | "leftOn"> | null): Values {
  return {
    fullName: employee?.fullName ?? "",
    position: employee?.position ?? "",
    hiredOn: employee?.hiredOn ?? "",
    leftOn: employee?.leftOn ?? "",
  };
}

/** Adds or edits an employee. A person without a login can still be planned for work. */
export function EmployeeDrawer({ employee, onClose, onSaved, listHref }: { employee: EmployeeRow | null; onClose: () => void; onSaved: (saved: EmployeeRow, created: boolean) => void; listHref: string }) {
  const run = useRunChange();
  const [dirty, setDirty] = useState(false);
  const defaults = useMemo(() => toValues(employee), [employee]);
  const submit = useCallback(
    (values: Values, attempt: { key: string; version: number | null | undefined }) =>
      run(
        EmployeeSaveDocument,
        {
          id: employee?.id ?? null,
          version: employee ? attempt.version : null,
          input: { fullName: values.fullName, position: values.position || null, hiredOn: values.hiredOn || null, leftOn: values.leftOn || null },
        },
        "employeeSave",
        attempt.key,
      ),
    [run, employee],
  );

  return (
    <Drawer open onClose={onClose} dirty={dirty} title={employee ? t("employees.editTitle", { name: employee.fullName }) : t("employees.addTitle")}>
      <Form
        id={`employee-${employee?.id ?? "new"}`}
        schema={schema}
        defaultValues={defaults}
        version={employee?.version}
        submit={submit}
        toValues={(current) => toValues(current as EmployeeRow)}
        onDirtyChange={setDirty}
        onSaved={(saved) => onSaved(saved as EmployeeRow, !employee)}
        listHref={listHref}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <TextField name="fullName" label={t("employees.fullName")} required autoComplete="off" />
        <TextField name="position" label={t("employees.position")} hint={t("employees.positionHint")} autoComplete="off" />
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField name="hiredOn" label={t("employees.hiredOn")} type="date" />
          <TextField name="leftOn" label={t("employees.leftOn")} type="date" hint={t("employees.leftOnHint")} />
        </div>
      </Form>
    </Drawer>
  );
}
