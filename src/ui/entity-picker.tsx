"use client";

import { Search, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "./button";
import { cn } from "./cn";
import { t } from "./messages";

/** How long typing pauses before the search runs, in ms. */
const SEARCH_DELAY_MS = 300;

export interface EntityOption {
  id: string;
  label: string;
  /** A second line, such as the phone of a customer. */
  detail?: string | null;
}

/**
 * Search and choose a customer, item or employee, or create a new one in place. A combobox: arrows move, Enter
 * chooses, Escape closes. See docs/ui/components.md#entitypicker.
 */
export function EntityPicker({
  label,
  value,
  search,
  onChange,
  createLabel,
  onCreate,
  placeholder,
  error,
  labelHidden = false,
}: {
  label: string;
  value: EntityOption | null;
  /** Finds options for a text. */
  search: (text: string) => Promise<EntityOption[]>;
  onChange: (option: EntityOption | null) => void;
  /** The last entry of the list, such as "New customer"; it gets the typed text. */
  createLabel?: (text: string) => string;
  onCreate?: (text: string) => void;
  placeholder?: string;
  error?: string | null;
  /** Keeps the label for screen readers only, under a heading that already says it, so no "Customer" sits over "Customer". */
  labelHidden?: boolean;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<EntityOption[]>([]);
  const [searching, setSearching] = useState(false);
  const [active, setActive] = useState(0);
  const latest = useRef(0);

  useEffect(() => {
    if (!open) return;
    const ask = ++latest.current;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      const found = await search(text.trim());
      // Only the answer to the newest text counts.
      if (ask === latest.current) {
        setOptions(found);
        setActive(0);
        setSearching(false);
      }
    }, SEARCH_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [text, open, search]);

  const entries = [...options.map((option) => ({ kind: "option" as const, option })), ...(onCreate && createLabel ? [{ kind: "create" as const }] : [])];
  const pick = (index: number) => {
    const entry = entries[index];
    if (!entry) return;
    setOpen(false);
    if (entry.kind === "create") return onCreate?.(text.trim());
    onChange(entry.option);
    setText("");
  };
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((current) => Math.min(current + 1, entries.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      pick(active);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  if (value) {
    return (
      <div className="flex flex-col gap-1">
        <span className={labelHidden ? "sr-only" : "font-medium text-text"}>{label}</span>
        <div className="flex min-h-control-touch lg:min-h-control items-center justify-between gap-2 rounded-control border border-border-input bg-surface-muted px-3">
          <span>
            <span className="font-medium">{value.label}</span>
            {value.detail && <span className="text-text-muted"> · {value.detail}</span>}
          </span>
          <Button tone="quiet" aria-label={t("picker.change", { label })} icon={<X aria-hidden size={16} />} onClick={() => onChange(null)} />
        </div>
      </div>
    );
  }
  return (
    <div className="relative flex flex-col gap-1">
      <label htmlFor={id} className={labelHidden ? "sr-only" : "font-medium text-text"}>
        {label}
      </label>
      <div className="relative">
        <Search aria-hidden size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-muted" />
        <input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && entries.length > 0 ? `${id}-option-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          value={text}
          placeholder={placeholder}
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={keys}
          className={cn("min-h-control-touch lg:min-h-control w-full rounded-control border bg-surface pr-3 pl-9 text-base text-text", error ? "border-danger" : "border-border-input")}
        />
      </div>
      {error && (
        <p id={`${id}-error`} className="text-sm font-medium text-danger">
          {error}
        </p>
      )}
      {open && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute top-full z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-control border border-border bg-surface p-1 shadow-overlay">
          {searching && options.length === 0 && <li className="px-3 py-2 text-text-muted">{t("common.loading")}</li>}
          {!searching && options.length === 0 && <li className="px-3 py-2 text-text-muted">{t("picker.nothing")}</li>}
          {entries.map((entry, index) => (
            <li
              key={entry.kind === "option" ? entry.option.id : "create"}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(index)}
              className={cn("cursor-pointer rounded-control px-3 py-2", index === active ? "bg-surface-muted" : null, entry.kind === "create" ? "font-medium text-brand" : null)}
            >
              {entry.kind === "option" ? (
                <>
                  <span className="font-medium">{entry.option.label}</span>
                  {entry.option.detail && <span className="text-text-muted"> · {entry.option.detail}</span>}
                </>
              ) : (
                createLabel!(text.trim())
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
