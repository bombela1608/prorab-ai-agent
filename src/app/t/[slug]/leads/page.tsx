import type { Metadata } from "next";
import { LeadBoardDocument, LeadColumnDocument, type LeadFilter } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { BOARD_STATUSES, CLOSED_STATUSES, LIST_VIEW, SEARCH_PARAM, SOURCE_PARAM, STAGE_PARAM, VIEW_PARAM, type StageChoice } from "./lead-shared";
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
  const view = query[VIEW_PARAM] === LIST_VIEW ? "list" : "board";
  const filter: LeadFilter = {
    pipelineId: pipeline?.id ?? null,
    status: BOARD_STATUSES,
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
