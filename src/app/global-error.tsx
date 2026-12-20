"use client";

import "./globals.css";
import { t } from "@/ui/messages";

/**
 * The page shown when the root layout itself fails. The build also copies it to the static 500.html, which Next.js
 * serves when even this page cannot be made for the request. That copy has no nonce, so the Content-Security-Policy
 * refuses its scripts (#351). So the page needs no script: plain text and a plain link that loads the same address again.
 * It takes no props: it shows neither the error nor a button that would call `reset`.
 */
export default function GlobalError() {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col items-center justify-center gap-3 p-6 text-center">
        <title>{t("common.appName")}</title>
        <h1 className="text-xl font-semibold">{t("errors.internal")}</h1>
        <p>{t("errors.pageFailedHint")}</p>
        <p className="font-medium underline">
          <a href="">{t("errors.reload")}</a>
        </p>
      </body>
    </html>
  );
}
