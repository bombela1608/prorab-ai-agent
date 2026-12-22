import { KpiCard } from "@/ui/kpi-card";
import { t } from "@/ui/messages";
import { RESULTS_DAYS, solvedShare, type AiResultNumbers } from "./results-parts";

// The results of AI on /settings/assistant (PILOT-F3.7, #411): the conversations of the last 7 days, and how many
// AI solved alone, from aiResults.

export function AssistantResults({ results }: { results: AiResultNumbers }) {
  const share = solvedShare(results);
  return (
    <section aria-labelledby="assistant-results" className="flex flex-col gap-3">
      <h2 id="assistant-results" className="text-lg font-semibold text-text">
        {t("assistant.results.title", { days: RESULTS_DAYS })}
      </h2>
      {results.conversations === 0 ? (
        <p className="text-text-muted">{t("assistant.results.none", { days: RESULTS_DAYS })}</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <KpiCard label={t("assistant.results.conversations")} value={results.conversations} />
          <KpiCard
            label={t("assistant.results.solvedAlone")}
            value={results.solvedAlone}
            detail={share === null ? undefined : t("assistant.results.share", { percent: share })}
          />
        </div>
      )}
      <p className="text-sm text-text-muted">{t("assistant.results.hint")}</p>
    </section>
  );
}
