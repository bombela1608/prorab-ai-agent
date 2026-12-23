"use client";

import * as Popover from "@radix-ui/react-popover";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "./button";
import { cn } from "./cn";
import { t } from "./messages";

// A guided tour through steps on one or more pages (PILOT-F11). See docs/ui/components.md#tour.
// The component knows nothing about the demo, so help in real companies can use it later (V1-F6).

/** One step: the element with `data-tour="{target}"` on the page `path`, with a title and 1 to 3 sentences. */
export interface TourStep {
  target: string;
  title: string;
  body: string;
  /** The page of the step, such as `/t/demo/orders/1`. Without it the step is on any page. */
  path?: string;
  /** A button of the step besides Back, Next and End tour, such as "Take the phone tour" on the last step. */
  action?: { label: string; onClick: () => void };
}

export interface TourProps {
  steps: readonly TourStep[];
  /** Names the tour in the session storage, such as `office`, so a reload continues at the same step. */
  name: string;
  /** The path of the page that is open now. */
  path: string;
  /** Opens the page of a step. */
  onNavigate: (path: string) => void;
  /** Called when the visitor ends the tour, also with Escape. */
  onEnd: () => void;
}

/** How long "Next" waits for the element of a step before the box appears in the middle of the page. */
export const TOUR_WAIT_MS = 5_000;
/** How often the page is searched for the element while the tour waits. */
const LOOK_EVERY_MS = 100;
/** Below this width the box is a sheet at the bottom of the screen: the `sm` breakpoint of Tailwind. */
const PHONE_QUERY = "(max-width: 639px)";
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** Space between the element and the box, and between the box and the edge of the screen. */
const BOX_OFFSET = 12;
/** An element taller than this share of the screen leaves no room for the box above or below it: the box goes to a corner. */
const TALL_SHARE = 0.6;

const storageKey = (name: string) => `tour:${name}`;

/** The step kept for a tour, within 0 and the last step. 0 without one or with a value that is no step. */
export function savedStep(storage: Pick<Storage, "getItem"> | null, name: string, count: number): number {
  const value = Number(storage?.getItem(storageKey(name)) ?? 0);
  return Number.isInteger(value) && value >= 0 && value < count ? value : 0;
}

/** True while a tour is started and not ended: its step is kept in the session storage. */
export function isTourRunning(storage: Pick<Storage, "getItem"> | null, name: string): boolean {
  return storage?.getItem(storageKey(name)) != null;
}

/** Ends a tour: nothing of it stays in the session storage. */
export function endTour(name: string, storage: Pick<Storage, "removeItem"> = sessionStorage): void {
  storage.removeItem(storageKey(name));
}

/** Starts a tour at step 1 on the next mount, as "Show me around" does. */
export function restartTour(name: string, storage: Pick<Storage, "setItem"> = sessionStorage): void {
  storage.setItem(storageKey(name), "0");
}

/** The element of a step: found by `data-tour` only, never by class or text, so a change of the look keeps the tour. */
export function findTarget(root: ParentNode, target: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-tour="${CSS.escape(target)}"]`);
}

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", changed);
      return () => list.removeEventListener("change", changed);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Where the tour is: looking for the element, found it, gave up after TOUR_WAIT_MS, or on a page of no step. */
type Place = { kind: "waiting" } | { kind: "found"; element: HTMLElement } | { kind: "missing" } | { kind: "away" };

/** Follows the element of a step: waits up to TOUR_WAIT_MS for it, and looks again when it leaves the page. */
function useTarget(target: string, key: string, active: boolean): Place {
  // The place belongs to one step: a new step starts as "waiting" until the page is searched.
  const [found, setFound] = useState<{ key: string; place: Place } | null>(null);
  useEffect(() => {
    if (!active) return;
    const started = Date.now();
    let current: HTMLElement | null = null;
    const look = () => {
      const element = findTarget(document, target);
      if (element && element !== current) {
        current = element;
        setFound({ key, place: { kind: "found", element } });
      } else if (!element && current) {
        current = null;
        setFound({ key, place: { kind: "missing" } });
      } else if (!element && Date.now() - started >= TOUR_WAIT_MS) {
        setFound((before) => (before?.key === key && before.place.kind === "missing" ? before : { key, place: { kind: "missing" } }));
      }
    };
    const first = window.setTimeout(look);
    const timer = window.setInterval(look, LOOK_EVERY_MS);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [target, key, active]);
  if (!active) return { kind: "away" };
  return found?.key === key ? found.place : { kind: "waiting" };
}

/** True when the element is too tall for a box next to it, such as a whole conversation. Measured again on resize. */
function useTall(element: HTMLElement | null): boolean {
  const [tall, setTall] = useState<{ element: HTMLElement; tall: boolean } | null>(null);
  useEffect(() => {
    if (!element) return;
    const measure = () => setTall({ element, tall: element.getBoundingClientRect().height > window.innerHeight * TALL_SHARE });
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [element]);
  return tall?.element === element ? tall.tall : false;
}

const subscribeNothing = () => () => {};

/** True in the browser, false while the server renders: the session storage exists only in the browser. */
function useInBrowser(): boolean {
  return useSyncExternalStore(
    subscribeNothing,
    () => true,
    () => false,
  );
}

/** The darker page with a hole over the element, which stays visible. The page stays usable under it. */
function Spotlight({ element }: { element: HTMLElement | null }) {
  const [rect, setRect] = useState<DOMRect | null>(null);
  useEffect(() => {
    if (!element) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRect(element.getBoundingClientRect()));
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    window.addEventListener("scroll", measure, true);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      window.removeEventListener("scroll", measure, true);
      window.removeEventListener("resize", measure);
    };
  }, [element]);
  if (!element || !rect) return <div aria-hidden className="pointer-events-none fixed inset-0 z-40 bg-text/40" />;
  // The outline of the hole covers the rest of the screen, so the element itself is not darker.
  return (
    <div
      aria-hidden
      data-tour-spotlight=""
      className="pointer-events-none fixed z-40 rounded-control outline-[100vmax] outline-text/40 outline-solid"
      style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
    />
  );
}

interface BoxProps {
  titleId: string;
  bodyId: string;
  step: TourStep;
  number: number;
  total: number;
  onBack: (() => void) | null;
  onNext: (() => void) | null;
  onEnd: () => void;
}

/** The content of the box of a step: its number, title, sentences and the buttons. */
function StepContent({ titleId, bodyId, step, number, total, onBack, onNext, onEnd }: BoxProps) {
  return (
    <>
      <p className="text-sm text-text-muted">{t("tour.number", { number, total })}</p>
      <h2 id={titleId} className="mt-1 text-lg font-semibold">
        {step.title}
      </h2>
      <p id={bodyId} className="mt-2 text-base text-text-muted">
        {step.body}
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
        <Button tone="quiet" className="mr-auto" onClick={onEnd}>
          {t("tour.end")}
        </Button>
        {onBack && <Button onClick={onBack}>{t("tour.back")}</Button>}
        {step.action && (
          <Button tone={onNext ? "secondary" : "primary"} onClick={step.action.onClick}>
            {step.action.label}
          </Button>
        )}
        {onNext && (
          <Button tone="primary" onClick={onNext}>
            {t("tour.next")}
          </Button>
        )}
      </div>
    </>
  );
}

const BOX = "z-50 rounded-card border border-border bg-surface p-4 text-text shadow-overlay focus:outline-none";

/**
 * A tour through steps. Each step points at the element with its `data-tour`; the box shows the step next to it, and
 * the rest of the page is darker. On a phone the box is a sheet at the bottom, and the page scrolls to the element.
 * The step is kept in the session storage. Escape ends the tour.
 */
export function Tour({ steps, name, path, onNavigate, onEnd }: TourProps) {
  const loaded = useInBrowser();
  const [chosen, setIndex] = useState<number | null>(null);
  const index = chosen ?? (loaded ? savedStep(sessionStorage, name, steps.length) : 0);
  // The page that "Next" or "Continue the tour" left, and the one it opens: until it opens, the tour waits, not shrinks.
  const [leaving, setLeaving] = useState<{ from: string; to: string } | null>(null);
  const phone = useMedia(PHONE_QUERY);
  const reducedMotion = useMedia(REDUCED_MOTION_QUERY);
  const titleId = useId();
  const bodyId = useId();
  const box = useRef<HTMLDivElement>(null);

  const step = steps[index];
  const onPage = !step?.path || step.path === path;
  const away = loaded && !onPage && !(leaving?.from === path && leaving.to === step?.path);
  const place = useTarget(step?.target ?? "", String(index), loaded && onPage);

  const end = useCallback(() => {
    endTour(name);
    onEnd();
  }, [name, onEnd]);

  const go = useCallback(
    (next: number) => {
      sessionStorage.setItem(storageKey(name), String(next));
      setIndex(next);
      const page = steps[next].path;
      if (page && page !== path) {
        setLeaving({ from: path, to: page });
        onNavigate(page);
      }
    },
    [name, onNavigate, path, steps],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") end();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [end]);

  const element = place.kind === "found" ? place.element : null;
  const tall = useTall(element);
  const shown = loaded && !away && (place.kind === "found" || place.kind === "missing");

  useEffect(() => {
    if (!shown) return;
    element?.scrollIntoView({ block: phone ? "start" : "nearest", behavior: reducedMotion ? "auto" : "smooth" });
    // Focus moves into the box with each step, so the keyboard and screen readers follow the tour. A tall element moves
    // the box to a corner, which is another element, so focus moves again.
    box.current?.focus({ preventScroll: true });
  }, [shown, element, index, phone, reducedMotion, tall]);

  if (!loaded || !step) return null;
  const number = index + 1;
  const announce = (
    <p role="status" className="sr-only">
      {shown ? t("tour.announce", { number, total: steps.length, title: step.title }) : ""}
    </p>
  );

  if (away) {
    return (
      <div role="region" aria-label={t("tour.label")} className={cn(BOX, "fixed right-4 bottom-4 left-4 flex flex-wrap items-center gap-3 sm:left-auto sm:max-w-sm")}>
        <p className="text-base">{t("tour.away", { number, total: steps.length })}</p>
        <Button
          tone="primary"
          onClick={() => {
            setLeaving({ from: path, to: step.path! });
            onNavigate(step.path!);
          }}
        >
          {t("tour.continue")}
        </Button>
        <Button tone="quiet" onClick={end}>
          {t("tour.end")}
        </Button>
      </div>
    );
  }
  if (!shown) return announce;

  const content = (
    <StepContent
      titleId={titleId}
      bodyId={bodyId}
      step={step}
      number={number}
      total={steps.length}
      onBack={index > 0 ? () => go(index - 1) : null}
      onNext={index < steps.length - 1 ? () => go(index + 1) : null}
      onEnd={end}
    />
  );
  const labels = { role: "dialog", "aria-modal": false, "aria-labelledby": titleId, "aria-describedby": bodyId, tabIndex: -1 } as const;
  const motion = reducedMotion ? "" : "transition-[transform,opacity] duration-[var(--motion-base)]";

  return (
    <>
      {announce}
      <Spotlight element={element} />
      {element && !phone && !tall ? (
        <Popover.Root open>
          <Popover.Anchor virtualRef={{ current: element }} />
          <Popover.Portal>
            <Popover.Content
              {...labels}
              ref={box}
              side="bottom"
              align="start"
              sideOffset={BOX_OFFSET}
              collisionPadding={BOX_OFFSET}
              // The visitor can use the page during the tour, so a click on it keeps the box; Escape is handled above.
              onInteractOutside={(event) => event.preventDefault()}
              onEscapeKeyDown={(event) => event.preventDefault()}
              onOpenAutoFocus={(event) => event.preventDefault()}
              className={cn(BOX, motion, "w-[min(24rem,calc(100vw-2rem))]")}
            >
              {content}
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      ) : (
        <div
          {...labels}
          ref={box}
          className={cn(
            BOX,
            motion,
            "fixed",
            phone
              ? "inset-x-0 bottom-0 rounded-b-none"
              : element
                ? "right-4 bottom-4 w-[min(24rem,calc(100vw-2rem))]"
                : "top-1/2 left-1/2 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2",
          )}
        >
          {content}
        </div>
      )}
    </>
  );
}

