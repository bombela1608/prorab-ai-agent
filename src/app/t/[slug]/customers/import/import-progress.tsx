"use client";

import { Download, Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useClient } from "urql";
import { ImportJobDocument, type ImportJobQuery } from "@/generated/graphql/staff";
import { Callout } from "@/ui/callout";
import { useCan, useShell } from "@/ui/data/shell";
import { t } from "@/ui/messages";
import { Steps } from "@/ui/steps";
import { customerImportHref, customersHref } from "../customer-paths";

// The progress and the result of an import (PILOT-F7). The import runs in the worker; the page can be left and opened
// again, and asks for the counts until the import has finished.

/** How often the page asks for the counts while the import runs. A file of 10,000 rows takes a few minutes. */
export const IMPORT_POLL_MS = 2000;

/** A count as the page writes it, such as 1,000. */
const formatNumber = (value: number) => value.toLocaleString("en-US");

type Job = NonNullable<ImportJobQuery["importJob"]>;

export function ImportProgress({ initial }: { initial: Job }) {
  const client = useClient();
  const { slug } = useShell();
  const canImport = useCan("customer.manage");
  const [job, setJob] = useState(initial);
  const finished = job.finishedAt !== null;

  useEffect(() => {
    if (finished) return;
    const timer = window.setInterval(async () => {
      const answer = await client.query(ImportJobDocument, { id: job.id }, { requestPolicy: "network-only" }).toPromise();
      // A failed look keeps the counts; the next one tries again.
      if (answer.data?.importJob) setJob(answer.data.importJob);
    }, IMPORT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [client, finished, job.id]);

  const percent = job.total > 0 ? Math.floor((job.processed / job.total) * 100) : 100;
  const steps = (["file", "columns", "preview", "started"] as const).map((key) => ({
    key,
    label: t(`customers.import.step.${key}`),
    state: key !== "started" || finished ? ("done" as const) : ("current" as const),
  }));

  return (
    <div className="flex flex-col gap-6">
      <div className="sm:max-w-xs">
        <Steps label={t("customers.import.stepsLabel")} steps={steps} />
      </div>
      {!finished && (
        <section aria-labelledby="import-running" className="flex max-w-xl flex-col gap-3">
          <h2 id="import-running" className="text-lg font-semibold text-text">
            {t("customers.import.running")}
          </h2>
          <div
            role="progressbar"
            aria-label={t("customers.import.progressLabel")}
            aria-valuemin={0}
            aria-valuemax={job.total}
            aria-valuenow={job.processed}
            aria-valuetext={t("customers.import.progress", { processed: formatNumber(job.processed), total: formatNumber(job.total) })}
            className="h-3 overflow-hidden rounded-full bg-surface-muted"
          >
            <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-base text-text">{t("customers.import.progress", { processed: formatNumber(job.processed), total: formatNumber(job.total) })}</p>
          <p className="text-base text-text-muted">{t("customers.import.canLeave")}</p>
        </section>
      )}
      {finished && (
        <section aria-labelledby="import-result" className="flex flex-col gap-4">
          <h2 id="import-result" className="text-lg font-semibold text-text">
            {t("customers.import.resultTitle")}
          </h2>
          <dl className="grid max-w-xl grid-cols-3 gap-3">
            <Count label={t("customers.import.imported")} value={job.imported} />
            <Count label={t("customers.import.known")} value={job.known} />
            <Count label={t("customers.import.refused")} value={job.rejected} />
          </dl>
          {job.reportFile?.downloadUrl ? (
            <Callout
              tone={job.rejected > 0 ? "warning" : "info"}
              title={t("customers.import.reportTitle")}
              action={
                <div className="flex flex-wrap gap-3">
                  <a href={job.reportFile.downloadUrl} download={job.reportFile.name} className="inline-flex items-center gap-2 font-medium text-brand underline">
                    <Download aria-hidden size={16} />
                    {t("customers.import.download")}
                  </a>
                  {canImport && (
                    <Link href={customerImportHref(slug)} className="inline-flex items-center gap-2 font-medium text-brand underline">
                      <Upload aria-hidden size={16} />
                      {t("customers.import.again")}
                    </Link>
                  )}
                </div>
              }
            >
              {t("customers.import.reportText")}
            </Callout>
          ) : (
            <Callout tone="success">{t("customers.import.allImported")}</Callout>
          )}
          <Link href={customersHref(slug)} className="font-medium text-brand underline">
            {t("customers.import.toCustomers")}
          </Link>
        </section>
      )}
    </div>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-card border border-border bg-surface p-4">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums text-text">{formatNumber(value)}</dd>
    </div>
  );
}
