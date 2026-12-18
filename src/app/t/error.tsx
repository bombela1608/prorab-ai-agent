"use client";

import { ErrorState } from "@/ui/error-state";

/** The frame of a company failed to load, so the menu is missing too. */
export default function ShellError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <main className="mx-auto max-w-xl p-6 font-body">
      <ErrorState reference={error.digest} onRetry={retry} />
    </main>
  );
}
