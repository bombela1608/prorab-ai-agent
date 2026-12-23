"use client";

import { Search, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "./button";
import { t } from "./messages";

/** How long typing pauses before the search runs, in ms. */
export const SEARCH_DELAY_MS = 300;

export type FilterDefinition =
  | { kind: "search"; name: string; label: string; placeholder?: string }
  | { kind: "select"; name: string; label: string; allLabel: string; options: { value: string; label: string }[] };

/** A search box kept in the URL under `name`. */
export function searchFilter(name: string, label: string, placeholder?: string): FilterDefinition {
  return { kind: "search", name, label, placeholder };
}

/** A choice kept in the URL under `name`. The empty choice, `allLabel`, filters nothing. */
export function selectFilter(name: string, label: string, allLabel: string, options: { value: string; label: string }[]): FilterDefinition {
  return { kind: "select", name, label, allLabel, options };
}

/**
 * Filters kept in the URL, so a link opens the same view. A change replaces the URL, and the server component loads the rows again.
 * `pending` is true until the new rows are there.
 */
export function useUrlFilters(filters: FilterDefinition[]) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const names = useMemo(() => filters.map((filter) => filter.name), [filters]);
  const fromUrl = useMemo(() => Object.fromEntries(names.map((name) => [name, params.get(name) ?? ""])), [names, params]);
  const [draft, setDraft] = useState<Record<string, string>>(fromUrl);
  const timer = useRef<number | undefined>(undefined);

  const apply = useCallback(
    (values: Record<string, string>) => {
      // The URL of now, not of the last render: other parts of the page may have changed it meanwhile.
      const next = new URLSearchParams(window.location.search);
      for (const [name, raw] of Object.entries(values)) {
        const value = raw?.trim() ?? "";
        if (value) next.set(name, value);
        else next.delete(name);
      }
      const query = next.toString();
      startTransition(() => router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false }));
    },
    [pathname, router],
  );

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const set = useCallback(
    (name: string, value: string) => {
      const values = { ...draft, [name]: value };
      setDraft(values);
      window.clearTimeout(timer.current);
      // Typing waits for a pause; a choice applies at once.
      const delay = filters.find((filter) => filter.name === name)?.kind === "select" ? 0 : SEARCH_DELAY_MS;
      timer.current = window.setTimeout(() => apply(values), delay);
    },
    [draft, apply, filters],
  );

  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    const empty = Object.fromEntries(names.map((name) => [name, ""]));
    setDraft(empty);
    apply(empty);
  }, [names, apply]);

  /**
   * Sets a URL parameter that is not one of the filters, such as "Show archived", at once. A search still waiting for
   * its pause goes along, so it is not lost, and `pending` shows the load (#167). An empty value removes the parameter.
   */
  const setParam = useCallback(
    (name: string, value: string) => {
      window.clearTimeout(timer.current);
      apply({ ...draft, [name]: value });
    },
    [draft, apply],
  );

  const activeCount = names.filter((name) => fromUrl[name]).length;
  return { filters, values: fromUrl, draft, set, setParam, clear, pending, activeCount };
}

export type UrlFilters = ReturnType<typeof useUrlFilters>;

/** Search and filters of a list, with the number of active ones and a way to clear them. See docs/ui/components.md#filterbar. */
export function FilterBar({ state }: { state: UrlFilters }) {
  const id = useId();
  return (
    <div role="search" className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end">
      {state.filters.map((filter) =>
        filter.kind === "select" ? (
          <div key={filter.name} className="flex w-full max-w-xs flex-col gap-1">
            <label htmlFor={`${id}-${filter.name}`} className="sr-only">
              {filter.label}
            </label>
            <select
              id={`${id}-${filter.name}`}
              value={state.draft[filter.name] ?? ""}
              onChange={(event) => state.set(filter.name, event.target.value)}
              className="min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface px-3 text-base text-text"
            >
              <option value="">{filter.allLabel}</option>
              {filter.options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
        <div key={filter.name} className="flex w-full max-w-md flex-col gap-1">
          <label htmlFor={`${id}-${filter.name}`} className="sr-only">
            {filter.label}
          </label>
          <div className="relative">
            <Search aria-hidden size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-muted" />
            <input
              id={`${id}-${filter.name}`}
              type="search"
              value={state.draft[filter.name] ?? ""}
              onChange={(event) => state.set(filter.name, event.target.value)}
              placeholder={filter.placeholder}
              autoComplete="off"
              className="min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface pr-3 pl-9 text-base text-text"
            />
          </div>
        </div>
        ),
      )}
      {state.activeCount > 0 && (
        <div className="flex items-center gap-2">
          <span className="text-sm text-text-muted">{t("common.activeFilters", { count: state.activeCount })}</span>
          <Button tone="quiet" onClick={state.clear} icon={<X aria-hidden size={16} />}>
            {t("common.clearFilters")}
          </Button>
        </div>
      )}
      <span aria-live="polite" className="sr-only">
        {state.pending ? t("common.loading") : ""}
      </span>
    </div>
  );
}
