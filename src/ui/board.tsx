"use client";

import { useId, useState, type DragEvent, type ReactNode } from "react";
import { cn } from "./cn";
import { useReadOnlyReason } from "./data/shell";
import { t } from "./messages";

export interface BoardColumn<Item> {
  id: string;
  title: string;
  /** All items of the column, also those not loaded yet. */
  count?: number | null;
  items: Item[];
  /** Why an item cannot be dropped here, or null if it can. */
  refuse?: (item: Item) => string | null;
  /** Below the items, such as "Load more" or a link to all. */
  footer?: ReactNode;
  /** Shown when the column has no items. */
  empty?: ReactNode;
}

export interface BoardProps<Item> {
  /** Names the board for screen readers. */
  label: string;
  columns: BoardColumn<Item>[];
  itemId: (item: Item) => string;
  renderItem: (item: Item) => ReactNode;
  /** Moves an item dropped on another column. Without it the board cannot be changed. */
  onMove?: (item: Item, columnId: string) => void;
}

const DRAG_TYPE = "application/x-board-item";

/**
 * Columns with cards that can be dragged to another column. A column that refuses a card says why while it is dragged
 * over it. Every move must also be offered in a menu of the card, for keyboard and phone. See docs/ui/components.md#board.
 * In a read-only company or the demo, cards can still be dragged, and every column refuses them with the reason.
 */
export function Board<Item>({ label, columns, itemId, renderItem, onMove }: BoardProps<Item>) {
  const readOnly = useReadOnlyReason();
  // Dragging shows why nothing moves, instead of a board that ignores the pointer (PILOT-F10).
  const draggable = Boolean(onMove) || readOnly !== null;
  const [dragged, setDragged] = useState<{ item: Item; from: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // Ids of the column headings are unique on the page, also with two boards on it.
  const boardId = useId();

  const end = () => {
    setDragged(null);
    setOver(null);
  };

  const drop = (column: BoardColumn<Item>) => (event: DragEvent) => {
    event.preventDefault();
    const current = dragged;
    end();
    if (!current || readOnly || current.from === column.id || column.refuse?.(current.item)) return;
    onMove?.(current.item, column.id);
  };

  return (
    // The board scrolls sideways on narrow screens; it takes the focus so the keyboard can scroll it.
    <section aria-label={label} tabIndex={0} className="flex gap-3 overflow-x-auto pb-4">
      {columns.map((column) => {
        const refusal = dragged && dragged.from !== column.id ? (readOnly ?? column.refuse?.(dragged.item) ?? null) : null;
        const target = dragged !== null && dragged.from !== column.id;
        const headingId = `${boardId}-column-${column.id}`;
        return (
          <div
            key={column.id}
            role="group"
            aria-labelledby={headingId}
            data-drop={target ? (refusal ? "refused" : "allowed") : undefined}
            onDragOver={(event) => {
              if (!target) return;
              setOver(column.id);
              if (!refusal) {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver((value) => (value === column.id ? null : value));
            }}
            onDrop={drop(column)}
            className={cn(
              "flex min-w-44 flex-1 flex-col gap-2 rounded-card border bg-surface-muted p-3",
              over === column.id && !refusal ? "border-brand" : "border-border",
              over === column.id && refusal ? "border-danger" : null,
            )}
          >
            <h2 id={headingId} className="flex items-center justify-between font-semibold text-text">
              <span>{column.title}</span>
              {column.count != null && <span className="text-sm font-normal text-text-muted">{column.count}</span>}
            </h2>
            {over === column.id && refusal && (
              <p role="status" className="rounded-control bg-danger-soft px-2 py-1 text-sm text-danger">
                {t("board.refused", { reason: refusal })}
              </p>
            )}
            <ul className="flex flex-col gap-2">
              {column.items.map((item) => (
                <li
                  key={itemId(item)}
                  draggable={draggable}
                  // Without onMove nothing can be dragged; a link dragged inside a card still sends dragstart here.
                  onDragStart={
                    draggable
                      ? (event) => {
                          event.dataTransfer.setData(DRAG_TYPE, itemId(item));
                          event.dataTransfer.effectAllowed = "move";
                          setDragged({ item, from: column.id });
                        }
                      : undefined
                  }
                  onDragEnd={end}
                  className={cn(draggable ? "cursor-grab" : null, dragged && itemId(dragged.item) === itemId(item) ? "opacity-50" : null)}
                >
                  {renderItem(item)}
                </li>
              ))}
            </ul>
            {column.items.length === 0 && column.empty}
            {column.footer}
          </div>
        );
      })}
    </section>
  );
}
