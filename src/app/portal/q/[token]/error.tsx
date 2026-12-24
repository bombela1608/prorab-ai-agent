"use client";

import { t } from "@/ui/messages";

/** The page of a quote could not load, such as after too many tries from one address. Without the company, which did not load. */
export default function QuoteError() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-2 px-4 py-10 font-body text-text">
      <h1 className="font-heading text-2xl font-semibold">{t("portal.error.title")}</h1>
      <p>{t("portal.error.text")}</p>
    </main>
  );
}
