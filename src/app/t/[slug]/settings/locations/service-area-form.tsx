"use client";

import { CircleAlert } from "lucide-react";
import { useCallback, useMemo } from "react";
import { useWatch } from "react-hook-form";
import { z } from "zod";
import { POSTAL_CODES_MAX } from "@/modules/schedule/postal-codes";
import type { Outcome } from "@/ui/data/outcome";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { t } from "@/ui/messages";
import { useToast } from "@/ui/toast";
import { checkCodes, listText, splitPasted, tooMany, type AreaRow, type CheckedCode } from "./postal-codes";

// The postal codes a location serves (PILOT-F8.3, #454). An online booking goes to the location that lists the postal
// code of the customer (PILOT-B6.5). The list is pasted; wrong codes are marked before saving.

/** The variables of serviceAreaSave. */
export interface ServiceAreaSaveRequest {
  id: string | null;
  name: string;
  locationId: string;
  postalCodes: string[];
  version: number | null | undefined;
}

export interface ServiceAreaFormProps {
  location: { id: string; name: string };
  /** The country of the location, which tells the format of its codes. */
  country: string;
  /** The area of the location that the page edits, or null if it lists no codes yet. */
  area: AreaRow | null;
  /** The codes that other locations list, with their name. */
  takenBy: ReadonlyMap<string, string>;
  /** Sends serviceAreaSave with the idempotency key of the attempt. */
  save: (request: ServiceAreaSaveRequest, key: string) => Promise<Outcome<unknown>>;
  /** After a save, with the saved area. */
  onSaved?: (area: unknown) => void;
}

type Values = { postalCodes: string };

function problemText(entry: CheckedCode, country: string): string {
  switch (entry.problem) {
    case "taken":
      return t("serviceArea.problem.taken", { location: entry.takenBy ?? "" });
    case "zip4":
      return t("serviceArea.problem.zip4", { zip: entry.code.slice(0, 5) });
    case "too_long":
      return t("serviceArea.problem.tooLong");
    default:
      return country.toUpperCase() === "US" ? t("serviceArea.problem.formatUs") : country.toUpperCase() === "CA" ? t("serviceArea.problem.formatCa") : t("serviceArea.problem.format");
  }
}

/** The codes of the field as they will be saved, each with its mark. */
function CodeList({ country, takenBy }: { country: string; takenBy: ReadonlyMap<string, string> }) {
  const text = useWatch<Values, "postalCodes">({ name: "postalCodes" });
  const checked = useMemo(() => checkCodes(splitPasted(text ?? "", country), country, takenBy), [text, country, takenBy]);
  if (checked.length === 0) return <p className="text-sm text-text-muted">{t("serviceArea.none")}</p>;
  const wrong = checked.filter((entry) => entry.problem !== null).length;
  return (
    <div>
      <p className="mb-2 text-sm text-text-muted" aria-live="polite">
        {wrong === 0 ? t("serviceArea.count", { count: checked.length }) : t("serviceArea.countWrong", { count: checked.length, wrong })}
      </p>
      <ul aria-label={t("serviceArea.listLabel")} className="flex flex-wrap gap-2">
        {checked.map((entry) =>
          entry.problem === null ? (
            <li key={entry.code} className="rounded-control border border-border bg-surface-muted px-2 py-1 text-sm">
              {entry.code}
            </li>
          ) : (
            <li key={entry.code} className="flex min-w-0 max-w-full items-start gap-1 rounded-control border border-danger bg-surface px-2 py-1 text-sm text-danger">
              <CircleAlert aria-hidden size={16} className="mt-0.5 shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className="font-semibold">{entry.code}</span> {problemText(entry, country)}
              </span>
            </li>
          ),
        )}
      </ul>
    </div>
  );
}

/** The postal codes of one location, pasted as a list, with the wrong ones marked. */
export function ServiceAreaForm({ location, country, area, takenBy, save, onSaved }: ServiceAreaFormProps) {
  const toast = useToast();
  const schema = useMemo(
    () =>
      z.object({ postalCodes: z.string() }).superRefine((values, context) => {
        const codes = splitPasted(values.postalCodes, country);
        if (tooMany(codes)) context.addIssue({ code: "custom", path: ["postalCodes"], message: t("serviceArea.tooMany", { max: POSTAL_CODES_MAX }) });
        else if (checkCodes(codes, country, takenBy).some((entry) => entry.problem !== null)) {
          context.addIssue({ code: "custom", path: ["postalCodes"], message: t("serviceArea.fixMarked") });
        }
      }),
    [country, takenBy],
  );
  const defaults = useMemo<Values>(() => ({ postalCodes: listText(area?.postalCodes ?? []) }), [area]);

  const submit = useCallback(
    (values: Values, attempt: Attempt) =>
      save(
        {
          id: area?.id ?? null,
          name: area?.name ?? location.name,
          locationId: location.id,
          postalCodes: splitPasted(values.postalCodes, country),
          version: area ? attempt.version : null,
        },
        attempt.key,
      ),
    [save, area, location, country],
  );

  return (
    <section className="rounded-card border border-border bg-surface p-4 sm:p-6" aria-labelledby={`area-${location.id}`}>
      <h2 id={`area-${location.id}`} className="mb-1 text-lg font-semibold text-text">
        {t("serviceArea.title")}
      </h2>
      <p className="mb-4 text-sm text-text-muted">{t("serviceArea.intro")}</p>
      <Form id={`service-area-${location.id}`} schema={schema} defaultValues={defaults} version={area?.version} submit={submit}
        onSaved={(saved) => {
          toast({ tone: "success", message: t("serviceArea.saved", { name: location.name }) });
          onSaved?.(saved);
        }} submitLabel={t("serviceArea.save")}>
        <TextField name="postalCodes" label={t("serviceArea.field")} hint={t("serviceArea.hint")} multiline />
        <CodeList country={country} takenBy={takenBy} />
      </Form>
    </section>
  );
}
