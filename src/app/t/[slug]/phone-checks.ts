// What a block of the start page must hold on a phone (PILOT-F7.D27, docs/ui): every link and button a touch target of
// at least 44 px, and nothing wider than the screen. For the Phone stories of the blocks.

/** The least size of a touch target on the phone. */
export const TOUCH_PX = 44;

/** Links and buttons of an element that are lower than a finger, as "name: height". Text links inside a sentence count not. */
export function smallTargets(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>("a, button"))
    .filter((target) => target.offsetParent !== null && !target.closest("p, td") && target.getBoundingClientRect().height < TOUCH_PX)
    .map((target) => `${target.textContent?.trim() || target.getAttribute("aria-label")}: ${Math.round(target.getBoundingClientRect().height)}`);
}

/** True if something in the element is wider than the element, so it would scroll sideways. */
export const overflowsSideways = (root: HTMLElement) => root.scrollWidth > root.clientWidth;
