import type { ReactNode } from "react";
import { t } from "./messages";

export interface AuthShellProps {
  title: string;
  /** Progress of a longer flow, such as "Step 1 of 2". */
  step?: string;
  children: ReactNode;
}

/** Centered card for sign-in and setup. See docs/ui/components.md#authshell. */
export function AuthShell({ title, step, children }: AuthShellProps) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-page px-4 py-8 font-body text-text">
      <header>
        <p className="mb-6 font-brand text-2xl font-bold text-brand">{t("common.appName")}</p>
      </header>
      <main className="w-full max-w-md rounded-card border border-border bg-surface p-6 shadow-card sm:p-8">
        {step && <p className="mb-1 text-sm text-text-muted">{step}</p>}
        <h1 className="mb-6 text-2xl font-semibold">{title}</h1>
        {children}
      </main>
    </div>
  );
}
