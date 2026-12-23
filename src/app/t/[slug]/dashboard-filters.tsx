"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useTransition } from "react";
import { cn } from "@/ui/cn";
import { t } from "@/ui/messages";
import { choiceHref, DASHBOARD_PERIODS, FILTERS_COOKIE_SECONDS, savedValue, type DashboardPeriod } from "./dashboard-filters-model";

// The choice of period and location at the top of the first screen (PILOT-F7.D25). Each period is a link, so the
// choice works and can be shared as an address; a click also keeps it in the member's cookie for the next visit. On the
// phone the choices wrap onto a second line, so none is cut off; from 640 px a row too long scrolls inside itself, so
// the page does not scroll sideways.

const OPTION = "inline-flex min-h-control-touch lg:min-h-control shrink-0 items-center rounded-pill border px-4 text-sm font-semibold transition-colors duration-[var(--motion-fast)]";

/** Keeps the choice in the member's cookie, for the pages of this company only. */
function keepChoice(cookie: string, path: string, choice: { period: DashboardPeriod; locationId: string | null }) {
  document.cookie = `${cookie}=${encodeURIComponent(savedValue(choice))}; path=${path}; max-age=${FILTERS_COOKIE_SECONDS}; samesite=lax`;
}

export interface DashboardFiltersProps {
  base: string;
  /** The cookie of this member, from filtersCookie. */
  cookie: string;
  period: DashboardPeriod;
  locationId: string | null;
  /** The locations the person may see; with fewer than two there is nothing to choose. */
  locations: readonly { id: string; name: string }[];
  className?: string;
}

export function DashboardFilters({ base, cookie, period, locationId, locations, className }: DashboardFiltersProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const selectId = useId();
  const keep = (choice: { period: DashboardPeriod; locationId: string | null }) => keepChoice(cookie, base, choice);
  const choose = (choice: { period: DashboardPeriod; locationId: string | null }) => {
    keep(choice);
    startTransition(() => router.push(choiceHref(base, choice), { scroll: false }));
  };
  return (
    <nav aria-label={t("dashboard.filters.label")} aria-busy={pending || undefined} className={cn("min-w-0", className)}>
      <div className="flex flex-wrap items-center gap-2 pb-1 sm:flex-nowrap sm:overflow-x-auto">
        <span className="sr-only">{t("dashboard.filters.period")}</span>
        {DASHBOARD_PERIODS.map((key) => (
          <Link
            key={key}
            href={choiceHref(base, { period: key, locationId })}
            scroll={false}
            aria-current={key === period ? "true" : undefined}
            onClick={() => keep({ period: key, locationId })}
            className={cn(OPTION, key === period ? "border-brand bg-brand text-on-brand" : "border-border-input bg-surface text-text hover:border-brand hover:bg-brand-soft hover:text-brand")}
          >
            {t(`dashboard.filters.periods.${key}`)}
          </Link>
        ))}
        {locations.length > 1 && (
          <span className="flex shrink-0 items-center gap-2 pl-2">
            <label htmlFor={selectId} className="text-sm text-text-muted">
              {t("dashboard.filters.location")}
            </label>
            <select
              id={selectId}
              value={locationId ?? ""}
              onChange={(event) => choose({ period, locationId: event.target.value || null })}
              className="min-h-control-touch lg:min-h-control rounded-pill border border-border-input bg-surface px-3 text-sm text-text"
            >
              <option value="">{t("dashboard.filters.allLocations")}</option>
              {locations.map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </span>
        )}
      </div>
    </nav>
  );
}
