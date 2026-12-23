import { closestCenter, KeyboardCode, pointerWithin, type ClientRect, type CollisionDetection, type KeyboardCoordinateGetter, type Modifier } from "@dnd-kit/core";
import { dateInZone } from "@/platform/time/zones";
import { instantOf, minutesInDay, MINUTES_PER_DAY, STEP_MINUTES } from "./calendar-layout";
import { DAY_MS } from "@/platform/time/units";

// Dragging in the calendar with the pointer and the keyboard: the time snaps to steps of 15 minutes, and the arrows
// move a step in time or to the next column or cell. See "Done when" 1 of MVP-F7.

/** Height of one step of 15 minutes in the day view, in rem. */
export const STEP_REM = 1;
/** After a drop, a click on the visit is the end of the drag, not a wish to open it. */
export const CLICK_AFTER_DRAG_MS = 300;
/** The pointer has to move this far before a press becomes a drag, so a click still opens the visit. */
export const DRAG_DISTANCE_PX = 4;

/** The keys of a keyboard drag. Enter opens the visit, so only Space picks it up. */
export const KEYBOARD_CODES = { start: [KeyboardCode.Space], cancel: [KeyboardCode.Esc], end: [KeyboardCode.Space, KeyboardCode.Enter] };

/**
 * When an arrow would take the visit out of view, dnd-kit scrolls the page in place of moving the visit. A smooth
 * scroll is cut short by the next arrow, so the visit showed and said another time than the one it lands on (#723).
 * An instant scroll goes the whole step every time, so the place shown, the time said and the landing agree.
 */
export const KEYBOARD_SCROLL: ScrollBehavior = "instant";

/** The height of one step in pixels, from the font size of the page. */
export function stepPixels(): number {
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) * STEP_REM;
}

/**
 * Moves the pointer in whole steps up and down, so the visit is always on a quarter hour. The keyboard moves in whole
 * steps already, partly by scrolling the page: rounding its part would draw the visit off the time it lands on (#723).
 * Nothing moves before a drag, also on the server.
 */
export function snapToSteps(step: () => number): Modifier {
  return ({ transform, activatorEvent }) =>
    transform.y === 0 || activatorEvent?.type === "keydown" ? transform : { ...transform, y: Math.round(transform.y / step()) * step() };
}

/** The pointer decides where a visit lands; with the keyboard, the column or cell nearest to the visit. */
export const landing: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  return under.length > 0 ? under : closestCenter(args);
};

const centerOf = (rect: ClientRect) => ({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });

/** The nearest rect whose center lies in the direction of the arrow, or null at the edge. */
export function nextInDirection(from: ClientRect, rects: ClientRect[], code: string): ClientRect | null {
  const start = centerOf(from);
  const contains = (rect: ClientRect) => rect.left <= start.x && start.x <= rect.right && rect.top <= start.y && start.y <= rect.bottom;
  // The cell or column the visit is in now is never the next one.
  const ahead = rects.filter((rect) => {
    if (contains(rect)) return false;
    const center = centerOf(rect);
    if (code === KeyboardCode.Right) return center.x > from.right - 1 && Math.abs(center.y - start.y) < rect.height / 2 + from.height;
    if (code === KeyboardCode.Left) return center.x < from.left + 1 && Math.abs(center.y - start.y) < rect.height / 2 + from.height;
    if (code === KeyboardCode.Down) return center.y > from.bottom - 1 && Math.abs(center.x - start.x) < rect.width / 2;
    if (code === KeyboardCode.Up) return center.y < from.top + 1 && Math.abs(center.x - start.x) < rect.width / 2;
    return false;
  });
  const distance = (rect: ClientRect) => Math.hypot(centerOf(rect).x - start.x, centerOf(rect).y - start.y);
  return ahead.sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

/**
 * Arrow keys while a visit is picked up. In the day view up and down move one step of time, left and right to the
 * next column. In the week view every arrow moves to the next cell. `onStep` hears each step of time: when the page
 * scrolls instead of the visit, the distance of the drag leaves it out, so the calendar counts the steps itself.
 */
export function arrowMoves(view: "day" | "week", step: () => number, onStep: (steps: number) => void): KeyboardCoordinateGetter {
  return (event, { currentCoordinates, context }) => {
    const code = event.code;
    if (view === "day" && (code === KeyboardCode.Up || code === KeyboardCode.Down)) {
      event.preventDefault();
      const steps = code === KeyboardCode.Down ? 1 : -1;
      onStep(steps);
      return { x: currentCoordinates.x, y: currentCoordinates.y + steps * step() };
    }
    if (![KeyboardCode.Left, KeyboardCode.Right, KeyboardCode.Up, KeyboardCode.Down].includes(code as KeyboardCode)) return undefined;
    event.preventDefault();
    const current = context.collisionRect;
    if (!current) return undefined;
    // In the day view the visit stays at its time: only the column counts, measured at the height of the visit.
    const rects = [...context.droppableRects.values()].map((rect) => (view === "day" ? { ...rect, top: current.top, bottom: current.bottom, height: current.height } : rect));
    const target = nextInDirection(current, rects, code);
    if (!target) return undefined;
    const from = centerOf(current);
    const to = centerOf(target);
    return { x: currentCoordinates.x + (to.x - from.x), y: currentCoordinates.y + (view === "day" ? 0 : to.y - from.y) };
  };
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** Minutes from the local midnight of `date` to an instant: below 0 for an instant of an earlier day, past 1440 for a later one. */
function minutesFrom(instant: string, date: string, zone: string): number {
  const own = dateInZone(new Date(instant), zone);
  return minutesInDay(instant, own, zone) + daysBetween(date, own) * MINUTES_PER_DAY;
}

/**
 * Where a dragged event lands: its start counted from the date of the column or cell it was picked up from, put on the
 * date it is dropped on, and moved by whole steps. Steps stop at the edges of that day, so a drag never reaches a day
 * the view does not show; a start already outside the day stays where it is.
 */
export function landingTimes(event: { startsAt: string; endsAt: string }, picked: string, dropped: string, steps: number, zone: string): { startsAt: string; endsAt: string } {
  const start = minutesFrom(event.startsAt, picked, zone);
  const lowest = Math.min(start, 0);
  const highest = Math.max(start, MINUTES_PER_DAY - STEP_MINUTES);
  const minutes = Math.min(highest, Math.max(lowest, start + steps * STEP_MINUTES));
  const startsAt = instantOf(dropped, minutes, zone);
  const endsAt = new Date(Date.parse(startsAt) + Date.parse(event.endsAt) - Date.parse(event.startsAt)).toISOString();
  return { startsAt, endsAt };
}

/** True if a move ends where the event is: the same resource and the same instant, however it is written. */
export function samePlace(move: { startsAt: string; fromResourceId: string; toResourceId: string }, event: { startsAt: string }): boolean {
  return move.toResourceId === move.fromResourceId && Date.parse(move.startsAt) === Date.parse(event.startsAt);
}

/**
 * Remembers the last result by its key. During a drag dnd-kit calls onDragMove and the announcements for the same move,
 * in an order of its own: the first call computes the landing and its text, the others reuse them.
 */
export function lastByKey<Args extends unknown[], Value>(keyOf: (...args: Args) => string, compute: (...args: Args) => Value): (...args: Args) => Value {
  let last: { key: string; value: Value } | null = null;
  return (...args) => {
    const key = keyOf(...args);
    if (last?.key !== key) last = { key, value: compute(...args) };
    return last.value;
  };
}
