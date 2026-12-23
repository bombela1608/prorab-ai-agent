"use client";

import { MapPin, MoreHorizontal, Phone } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { z } from "zod";
import type { WorkOrderExtrasQuery } from "@/generated/graphql/staff";
import { Button } from "@/ui/button";
import { ConfirmDialog } from "@/ui/confirm-dialog";
import { Dialog } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { TextField } from "@/ui/fields";
import type { Outcome } from "@/ui/data/outcome";
import { useReadOnlyReason } from "@/ui/data/shell";
import { Form } from "@/ui/form";
import { formatMoney } from "@/ui/format";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { StatusBadge } from "@/ui/status-badge";
import { useToast } from "@/ui/toast";
import { useScheduleRefresh } from "../live-refresh";
import { SyncStatus, useKeptPages } from "../sync-status";
import { useSteps, type Steps } from "../use-steps";
import { addressText, customerOf, mapsHref, nextStep, otherPlannedDay, otherSteps, phoneHref, placeOf, REASON_STEPS, servicesOf, withWaiting, type Step, type WorkVisit } from "../work-model";
import { workHref } from "../work-paths";
import { VisitExtras } from "./visit-extras";
import { TOUR_TARGET } from "@/app/demo/tour-targets";

/** Longest note or reason. See "Texts" in docs/milestones/README.md#values. */
const TEXT_MAX = 2000;

type DialogStep = "finished" | "return_needed" | "customer_absent";
const isDialogStep = (step: Step): step is DialogStep => step === "finished" || REASON_STEPS.has(step);

/** Finish asks for an optional note and shows the balance; Must come again and Customer absent ask for a reason. */
function StepDialog({ visit, step, steps, onClose, onSaved }: { visit: WorkVisit; step: DialogStep; steps: Steps; onClose: () => void; onSaved: () => void }) {
  const finishing = step === "finished";
  const schema = useMemo(
    () => z.object({ text: finishing ? z.string().max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })) : z.string().trim().min(1, t("errors.required")).max(TEXT_MAX, t("errors.tooLongMax", { max: TEXT_MAX })) }),
    [finishing],
  );
  // The step waits on the phone first, with the moment the person confirmed it, and is sent from there.
  const submit = useCallback(
    async (values: { text: string }): Promise<Outcome<unknown>> => {
      await steps.add({ visitId: visit.id, step, occurredAt: new Date().toISOString(), text: values.text.trim() || null });
      return { kind: "ok", value: null };
    },
    [steps, step, visit.id],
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
        onSaved={onSaved}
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
export function WorkVisitView({
  slug,
  zone,
  visit: loaded,
  extras,
  memberId,
  loadedAt,
}: {
  slug: string;
  zone: string;
  visit: WorkVisit | null;
  extras: WorkOrderExtrasQuery | null;
  memberId: string;
  loadedAt: string;
}) {
  useScheduleRefresh();
  useKeptPages(slug);
  const steps = useSteps(memberId);
  const toast = useToast();
  // In the demo or a read-only company the steps are shown disabled, with the reason (PILOT-F10).
  const readOnly = useReadOnlyReason();
  const [dialog, setDialog] = useState<DialogStep | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // The planned day of a visit that is started on another day: the start waits for a confirmation (#238).
  const [askStart, setAskStart] = useState<string | null>(null);
  const label = loaded ? servicesOf(loaded) || customerOf(loaded) : null;
  const status = <SyncStatus steps={steps} loadedAt={loadedAt} zone={zone} labelOf={(visitId) => (visitId === loaded?.id ? label : null)} />;

  if (!loaded) {
    return (
      <>
        <PageHeader title={t("work.gone")} />
        {status}
        <EmptyState title={t("work.gone")} description={t("work.goneHint")} action={<Link href={workHref(slug)}>{t("work.back")}</Link>} />
      </>
    );
  }
  // Steps that wait on the phone show at once, also without a connection.
  // Steps of a stopped visit are left out: the server refused one, so the visit stays where the server has it (#154).
  const visit = withWaiting(steps.latest(loaded), steps.sending);
  const waitingHere = steps.sending.filter((entry) => entry.visitId === visit.id);
  // A new step would join the stopped ones and be removed with them, so none can be added until they are removed.
  const stopped = steps.isStopped(visit.id);

  const reported = (step: Step) => {
    setDialog(null);
    setMenuOpen(false);
    toast({ tone: "success", message: t("work.reported", { step: t(`work.step.${step}`) }) });
  };
  // The time of a step is the moment the button is pressed, or the moment a start on another day is confirmed.
  const send = (step: Step) => void steps.add({ visitId: visit.id, step, occurredAt: new Date().toISOString(), text: null }).then(() => reported(step));
  const press = (step: Step) => {
    if (isDialogStep(step)) return setDialog(step);
    const plannedDay = step === "started" ? otherPlannedDay(visit, zone, new Date()) : null;
    if (plannedDay) return setAskStart(plannedDay);
    send(step);
  };

  const next = nextStep(visit);
  const others = otherSteps(visit);
  const place = placeOf(visit);
  const phone = phoneHref(visit);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

  const stepButton = (step: Step, main: boolean) => (
    <Button key={step} tone={main ? "primary" : "secondary"} touch disabledReason={readOnly ?? (stopped ? t("work.stoppedBlocks") : undefined)} onClick={() => press(step)} className={main ? "w-full text-lg" : "w-full"}>
      {t(`work.step.${step}`)}
    </Button>
  );

  return (
    <div className="mx-auto flex max-w-lg flex-col gap-4">
      <Link href={workHref(slug)} className="inline-flex min-h-control-touch items-center self-start text-link underline">
        {t("work.back")}
      </Link>
      <PageHeader title={servicesOf(visit) || customerOf(visit)} status={<StatusBadge machine="appointment" state={visit.status} />} />
      {status}
      {waitingHere.length > 0 && (
        <ul aria-label={t("work.waitingMark")} className="flex flex-col gap-1 text-sm">
          {waitingHere.map((entry) => (
            <li key={`${entry.step}-${entry.occurredAt}`}>
              ✓ {t(`work.step.${entry.step}`)} {time.format(new Date(entry.occurredAt))} · <span className="font-semibold">{t("work.waitingMark")}</span>
            </li>
          ))}
        </ul>
      )}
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

      <section aria-label={t("work.more")} data-tour={TOUR_TARGET.visitSteps} className="flex flex-col gap-2">
        {stopped && <p className="text-sm text-text-muted">{t("work.stoppedBlocks")}</p>}
        {next ? <div data-tour={TOUR_TARGET.visitNextStep} className="[&>button]:w-full [&>button]:text-lg">{stepButton(next, true)}</div> : <p className="text-text-muted">{t("work.nothingLeft")}</p>}
        {others.length > 0 && (
          <>
            <Button touch icon={<MoreHorizontal aria-hidden size={20} />} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
              {t("work.more")}
            </Button>
            {menuOpen && <div className="flex flex-col gap-2 [&>button]:w-full">{others.map((step) => stepButton(step, false))}</div>}
          </>
        )}
      </section>
      {visit.order && (
        <div data-tour={TOUR_TARGET.visitExtras}>
          {!steps.online ? (
            <p className="text-sm text-text-muted">{t("work.needsConnection")}</p>
          ) : extras ? (
            <VisitExtras visit={visit} extras={extras} />
          ) : (
            <p className="text-sm text-text-muted">{t("work.extrasLater")}</p>
          )}
        </div>
      )}
      <ConfirmDialog
        open={askStart !== null}
        onOpenChange={(open) => !open && setAskStart(null)}
        title={t("work.startOtherDay.title")}
        consequence={t("work.startOtherDay.text", { day: askStart ?? "" })}
        confirmLabel={t("work.startOtherDay.confirm")}
        onConfirm={() => {
          setAskStart(null);
          send("started");
        }}
      />
      {dialog && <StepDialog visit={visit} step={dialog} steps={steps} onClose={() => setDialog(null)} onSaved={() => reported(dialog)} />}
    </div>
  );
}
