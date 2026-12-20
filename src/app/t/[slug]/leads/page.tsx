import type { Metadata } from "next";
import { LeadBoardDocument, LeadColumnDocument, type LeadFilter } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import Link from "next/link";
import { addDays, isCalendarDate, zonedToUtc } from "@/platform/time/zones";
import { formatCalendarDate } from "@/ui/format";
import { BOARD_STATUSES, CLOSED_STATUSES, FROM_PARAM, funnelFilter, isFunnelStep, leadsHref, LIST_VIEW, SEARCH_PARAM, SOURCE_PARAM, STAGE_PARAM, STEP_PARAM, TO_PARAM, VIEW_PARAM, type StageChoice } from "./lead-shared";
import { LeadsView } from "./leads-view";
import { NewLeadButton } from "./new-lead-button";

export const metadata: Metadata = { title: t("leads.title") };

const text = (value: string | string[] | undefined) => (typeof value === "string" && value.trim() ? value.trim() : null);

/**
 * Requests that are not agreed yet, as a board with a column per stage or as a list.
 * Cost: `LeadBoard`, then one `LeadColumn` per stage of the board (five for a new company), or one for the list.
 */
export default async function LeadsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { slug } = await params;
  const query = await searchParams;
  const context = await requireStaff(slug, "lead.read");
  const board = await runOperation(context, LeadBoardDocument, {});
  const pipeline = board.pipelines[0];
  const stages: StageChoice[] = [...(pipeline?.stages ?? [])].sort((a, b) => a.position - b.position);
  // A step of the dashboard's Conversion (PILOT-F7.D16): the leads created on these days in the company's zone.
  const funnel = funnelOf(query, board.tenant.timeZone);
  const view = funnel || query[VIEW_PARAM] === LIST_VIEW ? "list" : "board";
  const filter: LeadFilter = {
    pipelineId: pipeline?.id ?? null,
    status: BOARD_STATUSES,
    ...(funnel ? funnelFilter(funnel.step, funnel.period) : {}),
    search: text(query[SEARCH_PARAM]),
    sourceId: text(query[SOURCE_PARAM]),
  };

  let columns = null;
  let list = null;
  if (view === "board") {
    const pages = await Promise.all(
      stages.map((stage) =>
        runOperation(context, LeadColumnDocument, {
          filter: { ...filter, stageId: stage.id },
          sort: CLOSED_STATUSES.includes(stage.leadStatus) ? "NEWEST_FIRST" : "OLDEST_FIRST",
        }),
      ),
    );
    columns = Object.fromEntries(stages.map((stage, index) => [stage.id, pages[index].leads]));
  } else {
    list = (
      await runOperation(context, LeadColumnDocument, {
        filter: { ...filter, stageId: text(query[STAGE_PARAM]) },
        sort: "NEWEST_FIRST",
      })
    ).leads;
  }

  return (
    <>
      <PageHeader title={t("leads.title")} actions={<NewLeadButton />} />
      {funnel && (
        <p className="mb-3 flex flex-wrap items-center gap-x-3">
          <span className="font-medium">{t(`leads.funnel.${funnel.step}`, { from: formatCalendarDate(funnel.from), to: formatCalendarDate(funnel.to) })}</span>
          <Link href={leadsHref(slug)} className="inline-flex min-h-control-touch items-center text-sm font-medium text-brand underline lg:min-h-control">
            {t("leads.funnel.all")}
          </Link>
        </p>
      )}
      <LeadsView
        slug={slug}
        view={view}
        stages={stages}
        sources={board.leadSources}
        currency={board.tenant.currency}
        filter={view === "list" ? { ...filter, stageId: text(query[STAGE_PARAM]) } : filter}
        columns={columns}
        list={list}
        // eslint-disable-next-line react-hooks/purity -- the time of this page, so ages read the same on server and browser
        now={Date.now()}
      />
    </>
  );
}

/** The step of the funnel the address names, with its days and their instants; null if it names none or wrong days. */
function funnelOf(query: Record<string, string | string[] | undefined>, zone: string) {
  const [from, to, step] = [query[FROM_PARAM], query[TO_PARAM], query[STEP_PARAM]];
  if (typeof from !== "string" || typeof to !== "string" || !isCalendarDate(from) || !isCalendarDate(to) || from > to || !isFunnelStep(step)) return null;
  const start = zonedToUtc(from, "00:00", zone);
  const end = zonedToUtc(addDays(to, 1), "00:00", zone);
  if (!start || !end) return null;
  return { step, from, to, period: { from: start.toISOString(), to: end.toISOString() } };
}
