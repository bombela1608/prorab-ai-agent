"use client";

import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useEffectEvent, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { cn } from "./cn";
import { Dialog } from "./dialog";
import { EmptyState } from "./empty-state";
import { ErrorState } from "./error-state";
import { t } from "./messages";

/** How long typing pauses before the search runs, in ms, as in EntityPicker. */
const SEARCH_DELAY_MS = 300;

/** One line of the results: a record or a page. */
export interface SearchEntry {
  key: string;
  label: string;
  detail?: string | null;
  href: string;
}

export interface SearchGroup {
  key: string;
  title: string;
  entries: SearchEntry[];
}

/** The answer of the server: records by kind, or why there are none. */
export type SearchAnswer = { kind: "ok"; groups: SearchGroup[] } | { kind: "failed"; reference: string | null } | { kind: "offline" };

export interface SearchDialogProps {
  /** Finds the records of a text of at least `minChars` characters. */
  find: (text: string) => Promise<SearchAnswer>;
  /** The pages of the menu of the person, found by name. */
  pages: SearchEntry[];
  /** The records last opened on this device, shown before typing. */
  recent: SearchEntry[];
  /** Called with an entry before its page opens, such as to keep it as last opened. */
  onOpen?: (entry: SearchEntry) => void;
  minChars: number;
  /** Open at the start, for stories. */
  defaultOpen?: boolean;
  /** Text at the start, for stories. */
  defaultText?: string;
}

type State = { status: "idle" } | { status: "loading" } | { status: "done"; groups: SearchGroup[] } | { status: "failed"; reference: string | null; offline: boolean };

/** True for `Ctrl K` and `⌘ K`. */
function isSearchKey(event: globalThis.KeyboardEvent): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k";
}

/** Apple devices name the key ⌘; the server does not know the device and renders Ctrl. */
const noChanges = () => () => {};
const onApple = () => /mac|iphone|ipad/i.test(navigator.userAgent);
const onServer = () => false;

/**
 * The search of the top bar: a button that opens a dialog, also with `Ctrl K` or `⌘ K` from any page. Records come by
 * kind, then pages by name. Arrows move, Enter opens, Escape closes. Below 640 px the dialog fills the screen.
 * See docs/ui/screens.md (Search) and PILOT-F9.
 */
export function SearchDialog({ find, pages, recent, onOpen, minChars, defaultOpen = false, defaultText = "" }: SearchDialogProps) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState(defaultText);
  const [state, setState] = useState<State>({ status: "idle" });
  const [active, setActive] = useState(0);
  const mac = useSyncExternalStore(noChanges, onApple, onServer);
  const latest = useRef(0);
  const query = text.trim();
  const long = query.length >= minChars;

  // Closing starts the next search empty, with the last opened records.
  const change = (open: boolean) => {
    setOpen(open);
    if (!open) {
      setText("");
      setState({ status: "idle" });
      setActive(0);
    }
  };
  const toggle = useEffectEvent(() => change(!open));

  useEffect(() => {
    const keys = (event: globalThis.KeyboardEvent) => {
      if (!isSearchKey(event)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, []);

  const run = useCallback(
    async (value: string) => {
      const ask = ++latest.current;
      setState({ status: "loading" });
      const answer = await find(value);
      // Only the answer to the newest text counts.
      if (ask !== latest.current) return;
      setState(answer.kind === "ok" ? { status: "done", groups: answer.groups } : { status: "failed", reference: answer.kind === "failed" ? answer.reference : null, offline: answer.kind === "offline" });
      setActive(0);
    },
    [find],
  );

  useEffect(() => {
    if (!open || !long) {
      latest.current += 1;
      return;
    }
    const timer = window.setTimeout(() => void run(query), SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [open, long, query, run]);

  const lower = query.toLowerCase();
  const matchingPages = query ? pages.filter((page) => page.label.toLowerCase().includes(lower)) : [];
  const records = long && state.status === "done" ? state.groups.filter((group) => group.entries.length > 0) : [];
  const groups: SearchGroup[] = query
    ? [...records, ...(matchingPages.length > 0 ? [{ key: "pages", title: t("search.pages"), entries: matchingPages }] : [])]
    : recent.length > 0
      ? [{ key: "recent", title: t("search.recent"), entries: recent }]
      : [];
  const entries = groups.flatMap((group) => group.entries);
  const current = Math.min(active, Math.max(entries.length - 1, 0));
  const optionId = (index: number) => `${id}-option-${index}`;
  const nothing = long && state.status === "done" && entries.length === 0;
  const foundCount = records.reduce((sum, group) => sum + group.entries.length, 0) + matchingPages.length;

  const choose = (entry: SearchEntry | undefined) => {
    if (!entry) return;
    onOpen?.(entry);
    change(false);
    router.push(entry.href);
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(Math.min(current + 1, entries.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.max(current - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(entries[current]);
    }
  };
  const status = !query
    ? t("search.hint")
    : !long
      ? t("search.tooShort", { count: minChars })
      : state.status === "loading"
        ? t("search.searching")
        : state.status === "done"
          ? t("search.found", { count: foundCount })
          : "";

  let index = -1;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-control-touch min-w-control-touch lg:min-h-control lg:min-w-0 items-center justify-center gap-2 rounded-control border border-border-input px-3 text-base text-text-muted hover:bg-surface-muted"
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Search aria-hidden size={16} />
        <span className="sr-only sm:not-sr-only">{t("search.open")}</span>
        <kbd aria-hidden className="hidden rounded border border-border px-1 font-body text-sm lg:inline">
          {mac ? "⌘ K" : "Ctrl K"}
        </kbd>
      </button>
      <Dialog open={open} onOpenChange={change} title={t("search.title")}>
        <div className="flex flex-col gap-3">
          <label htmlFor={`${id}-input`} className="font-medium text-text">
            {t("search.label")}
          </label>
          <div className="relative">
            <Search aria-hidden size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-muted" />
            <input
              id={`${id}-input`}
              // The dialog would focus its close button first; the search starts with typing.
              autoFocus
              type="search"
              role="combobox"
              aria-expanded={entries.length > 0}
              aria-controls={`${id}-list`}
              aria-autocomplete="list"
              aria-describedby={`${id}-status`}
              aria-activedescendant={entries.length > 0 ? optionId(current) : undefined}
              autoComplete="off"
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setActive(0);
              }}
              onKeyDown={keys}
              className="min-h-control-touch lg:min-h-control w-full rounded-control border border-border-input bg-surface pr-3 pl-9 text-base text-text"
            />
          </div>
          <p id={`${id}-status`} role="status" className="text-sm text-text-muted">
            {status}
          </p>

          {long && state.status === "failed" && (
            <ErrorState title={state.offline ? t("errors.offline") : t("search.failed")} reference={state.reference} onRetry={() => void run(query)} />
          )}
          {nothing && <EmptyState title={t("search.nothingTitle", { text: query })} description={t("search.nothingHint")} className="py-6" />}

          <div id={`${id}-list`} role="listbox" aria-label={t("search.results")} className={cn("flex flex-col gap-3", entries.length === 0 && "hidden")}>
            {groups.map((group) => (
              <div key={group.key} role="group" aria-labelledby={`${id}-${group.key}`}>
                <div id={`${id}-${group.key}`} role="presentation" className="px-3 pb-1 text-sm font-semibold text-text-muted">
                  {group.title}
                </div>
                {group.entries.map((entry) => {
                  index += 1;
                  const mine = index;
                  return (
                    <div
                      key={entry.key}
                      id={optionId(mine)}
                      role="option"
                      aria-selected={mine === current}
                      onMouseMove={() => setActive(mine)}
                      onClick={() => choose(entry)}
                      className={cn("flex cursor-pointer flex-col rounded-control px-3 py-2", mine === current ? "bg-brand-soft" : "hover:bg-surface-muted")}
                    >
                      <span className="font-medium text-text">{entry.label}</span>
                      {entry.detail && <span className="text-sm text-text-muted">{entry.detail}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </Dialog>
    </>
  );
}
