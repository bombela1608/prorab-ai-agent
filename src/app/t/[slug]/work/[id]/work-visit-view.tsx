"use client";

import { MapPin, MoreHorizontal, Phone } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import {
  WorkArriveDocument,
  WorkCustomerAbsentDocument,
  WorkDepartDocument,
  WorkFinishDocument,
  WorkReturnNeededDocument,
  WorkStartDocument,
  type WorkOrderExtrasQuery,
} from "@/generated/graphql/staff";
import { ActionButton } from "@/ui/action-button";
import { Button } from "@/ui/button";
import { useRunChange } from "@/ui/data/client";
import { Dialog } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { TextField } from "@/ui/fields";
import { Form, type Attempt } from "@/ui/form";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { useScheduleRefresh } from "../live-refresh";
import { addressText, customerOf, mapsHref, nextStep, otherSteps, phoneHref, placeOf, REASON_STEPS, servicesOf, type Step, type WorkVisit } from "../work-model";
import { workHref } from "../work-paths";
import { VisitExtras } from "./visit-extras";

/** Longest note or reason. See "Texts" in docs/milestones/README.md#values. */
const TEXT_MAX = 2000;

/** Steps that are sent at once, without a dialog. */
type SimpleStep = "departed" | "arrived" | "started";
type DialogStep = "finished" | "return_needed" | "customer_absent";
const isDialogStep = (step: Step): step is DialogStep => step === "finished" || REASON_STEPS.has(step);

/** Finish asks for an optional note and shows the balance; Must come again and Customer absent ask for a reason. */
function StepDialog({ visit, step, onClose, onSaved }: { visit: WorkVisit; step: DialogStep; onClose: () => void; onSaved: (visit: WorkVisit) => void }) {
  const run = useRunChange();
  const finishing = step === "finished";
  const schema = useMemo(
    () => z.object({ text: finishing ? z.string().max(TEXT_MAX, t("errors.too_long")) : z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.too_long")) }),
    [finishing],
  );
  const submit = useCallback(
    (values: { text: string }, attempt: Attempt) => {
      // The time is taken when the step is sent: the moment the person confirms it.
      const occurredAt = new Date().toISOString();
      const text = values.text.trim();
      if (step === "finished") return run(WorkFinishDocument, { id: visit.id, occurredAt, note: text || null }, "appointmentFinish", attempt.key);
      if (step === "return_needed") return run(WorkReturnNeededDocument, { id: visit.id, occurredAt, reason: text }, "appointmentReturnNeeded", attempt.key);
      return run(WorkCustomerAbsentDocument, { id: visit.id, occurredAt, reason: text }, "appointmentCustomerAbsent", attempt.key);
    },
    [run, step, visit.id],
  );
  const balance = visit.order?.balance;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={finishing ? t("work.finishTitle") : t(`work.step.${step}`)}
      description={finishing && balance ? t("work.balance", { amount: formatMoney(balance.amount, balance.currency) }) : undefined}
    >
      <Form
        id={`work-${step}-${visit.id}`}
        schema={schema}
        defaultValues={{ text: "" }}
        submit={submit}
        onSaved={(saved) => onSaved(saved as WorkVisit)}
        submitLabel={finishing ? t("work.step.finished") : t("work.send")}
        secondaryActions={<Button onClick={onClose}>{t("common.cancel")}</Button>}
      >
        <TextField
          name="text"
          label={finishing ? t("work.finishNote") : t("work.reason")}
          hint={finishing ? t("work.finishNoteHint") : step === "return_needed" ? t("work.returnHint") : t("work.absentHint")}
          multiline
          touch
          required={!finishing}
        />
      </Form>
    </Dialog>
  );
}

/** One visit of a specialist: where and for whom, one large button for the next step, and the other steps in a menu. */
export function WorkVisitView({ slug, zone, visit: loaded, extras }: { slug: string; zone: string; visit: WorkVisit | null; extras: WorkOrderExtrasQuery | null }) {
  useScheduleRefresh();
  const run = useRunChange();
  const toast = useToast();
  // The visit after a step; a newer load, after a step or a change of the office, replaces it.
  const [shown, setShown] = useState({ base: loaded, visit: loaded });
  if (shown.base !== loaded) setShown({ base: loaded, visit: loaded });
  const visit = shown.base === loaded ? shown.visit : loaded;
  const setVisit = (next: WorkVisit) => setShown({ base: loaded, visit: next });
  const [dialog, setDialog] = useState<DialogStep | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  if (!visit) {
    return (
      <>
        <PageHeader title={t("work.gone")} />
        <EmptyState title={t("work.gone")} description={t("work.goneHint")} action={<Link href={workHref(slug)}>{t("work.back")}</Link>} />
      </>
    );
  }

  const saved = (step: Step) => (record: unknown) => {
    setDialog(null);
    setMenuOpen(false);
    setVisit(record as WorkVisit);
    toast({ tone: "success", message: t("work.reported", { step: t(`work.step.${step}`) }) });
  };
  const press = (step: Step) => {
    if (isDialogStep(step)) return setDialog(step);
  };
  // The time of a step is the moment the button is pressed.
  const runStep = (step: SimpleStep) => (key: string) => {
    const variables = { id: visit.id, occurredAt: new Date().toISOString() };
    if (step === "departed") return run(WorkDepartDocument, variables, "appointmentDepart", key);
    if (step === "arrived") return run(WorkArriveDocument, variables, "appointmentArrive", key);
    return run(WorkStartDocument, variables, "appointmentStart", key);
  };

  const next = nextStep(visit);
  const others = otherSteps(visit);
  const place = placeOf(visit);
  const phone = phoneHref(visit);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

  const stepButton = (step: Step, main: boolean) =>
    isDialogStep(step) ? (
      <Button key={step} tone={main ? "primary" : "secondary"} touch onClick={() => press(step)} className={main ? "w-full text-lg" : "w-full"}>
        {t(`work.step.${step}`)}
      </Button>
    ) : (
      <ActionButton key={step} tone={main ? "primary" : "secondary"} touch run={runStep(step as SimpleStep)} onDone={saved(step)}>
        {t(`work.step.${step}`)}
      </ActionButton>
    );

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4">
      <Link href={workHref(slug)} className="self-start text-link underline">
        {t("work.back")}
      </Link>
      <PageHeader title={servicesOf(visit) || customerOf(visit)} status={<StatusBadge machine="appointment" state={visit.status} />} />
      <section className="flex flex-col gap-2 text-base">
        <p className="font-semibold">
          {customerOf(visit)} · {time.format(new Date(visit.startsAt))}–{time.format(new Date(visit.endsAt))}
        </p>
        {place && (
          <a href={mapsHref(place)} target="_blank" rel="noreferrer" className="flex min-h-control-touch items-center gap-2 text-link underline">
            <MapPin aria-hidden size={20} />
            {addressText(place)}
            <span className="sr-only">({t("work.openMaps")})</span>
          </a>
        )}
        {!visit.address && <p className="text-text-muted">{t("work.atLocation", { location: visit.location.name })}</p>}
        {visit.address?.accessNotes && <p className="text-text-muted">{t("work.accessNotes", { notes: visit.address.accessNotes })}</p>}
        {phone && (
          <a href={phone} className="flex min-h-control-touch items-center gap-2 text-link underline">
            <Phone aria-hidden size={20} />
            {t("work.call")}
          </a>
        )}
      </section>

      <section aria-label={t("work.more")} className="flex flex-col gap-2">
        {next ? <div className="[&>button]:w-full [&>button]:text-lg">{stepButton(next, true)}</div> : <p className="text-text-muted">{t("work.nothingLeft")}</p>}
        {others.length > 0 && (
          <>
            <Button touch icon={<MoreHorizontal aria-hidden size={20} />} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
              {t("work.more")}
            </Button>
            {menuOpen && <div className="flex flex-col gap-2 [&>button]:w-full">{others.map((step) => stepButton(step, false))}</div>}
          </>
        )}
      </section>
      {extras && visit.order ? <VisitExtras visit={visit} extras={extras} /> : visit.order && <p className="text-sm text-text-muted">{t("work.extrasLater")}</p>}
      {dialog && <StepDialog visit={visit} step={dialog} onClose={() => setDialog(null)} onSaved={saved(dialog)} />}
    </div>
  );
}
