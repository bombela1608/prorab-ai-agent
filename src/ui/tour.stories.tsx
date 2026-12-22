import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { TOUR_WAIT_MS, Tour, type TourStep } from "./tour";

// The tour (PILOT-F11) on a small page of its own, in its states, checked with axe by `npm run test:stories`.

const NAME = "story";
/** The widths of the viewports `phone` and `desktop` of .storybook/preview.tsx, those of done when 2. */
const PHONE_WIDTH = 320;
const DESKTOP_WIDTH = 1280;
const STEPS: TourStep[] = [
  { target: "numbers", title: "Numbers of the month", body: "Leads, orders and money of this month, compared with the last one.", path: "/dashboard" },
  { target: "next-step", title: "The next step", body: "The main button is always the next step of the order. Other steps are in the menu.", path: "/dashboard" },
  { target: "calendar", title: "The calendar", body: "Visits for each employee, with time off and time to travel.", path: "/calendar" },
];

/** Two pages with the elements of the steps. A link moves between them, as the menu of the app does. */
function Pages({ start, onEnd, steps = STEPS }: { start: string; onEnd: () => void; steps?: TourStep[] }) {
  const [path, setPath] = useState(start);
  const [running, setRunning] = useState(true);
  return (
    <div className="space-y-6 p-6 text-text">
      <nav className="flex gap-4">
        <button type="button" className="text-brand underline" onClick={() => setPath("/dashboard")}>
          Dashboard
        </button>
        <button type="button" className="text-brand underline" onClick={() => setPath("/other")}>
          Other page
        </button>
      </nav>
      <h1 className="text-2xl font-semibold">Page {path}</h1>
      {path === "/dashboard" && (
        <>
          <section data-tour="numbers" className="rounded-card border border-border bg-surface p-4">
            12 leads · 8 orders · $4,200
          </section>
          <button type="button" data-tour="next-step" className="rounded-control bg-brand px-4 py-2 text-on-brand">
            Confirm
          </button>
        </>
      )}
      {path === "/calendar" && (
        <section data-tour="calendar" className="rounded-card border border-border bg-surface p-4">
          Monday: Dina Roy, 10:00 Drain cleaning
        </section>
      )}
      {running && (
        <Tour
          steps={steps}
          name={NAME}
          path={path}
          onNavigate={setPath}
          onEnd={() => {
            setRunning(false);
            onEnd();
          }}
        />
      )}
    </div>
  );
}

/** Starts each story at the step given, as a reload of the page would find it. */
const atStep = (step: number) => () => {
  sessionStorage.setItem(`tour:${NAME}`, String(step));
  return () => sessionStorage.removeItem(`tour:${NAME}`);
};

const meta = {
  component: Pages,
  args: { start: "/dashboard", onEnd: fn() },
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "desktop", isRotated: false } },
} satisfies Meta<typeof Pages>;
export default meta;
type Story = StoryObj<typeof meta>;

const body = (canvasElement: HTMLElement) => within(canvasElement.ownerDocument.body);

/** The box next to the element, with the number, Back, Next and End tour; the keyboard alone moves through the steps. */
export const Step: Story = {
  beforeEach: atStep(0),
  play: async ({ canvasElement, args }) => {
    const page = body(canvasElement);
    const box = await page.findByRole("dialog", { name: "Numbers of the month" });
    await expect(window.innerWidth).toBe(DESKTOP_WIDTH);
    // Next to its element, below it.
    const element = canvasElement.querySelector("[data-tour=numbers]")!.getBoundingClientRect();
    await waitFor(() => expect(box.getBoundingClientRect().top).toBeGreaterThan(element.bottom));
    await expect(box.getBoundingClientRect().top - element.bottom).toBeLessThan(element.height);
    // The rest of the page is darker; the hole over the element keeps it visible.
    const hole = canvasElement.ownerDocument.querySelector("[data-tour-spotlight]")!.getBoundingClientRect();
    await waitFor(() => expect([hole.top, hole.left, hole.width]).toEqual([element.top, element.left, element.width]));
    await expect(box).toHaveTextContent("1 of 3");
    await expect(box).toHaveFocus();
    await expect(page.getByRole("status")).toHaveTextContent("Step 1 of 3: Numbers of the month");
    await expect(within(box).queryByRole("button", { name: "Back" })).toBeNull();
    await userEvent.tab();
    await userEvent.tab();
    await expect(within(box).getByRole("button", { name: "Next" })).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    const second = await page.findByRole("dialog", { name: "The next step" });
    await expect(second).toHaveTextContent("2 of 3");
    await expect(sessionStorage.getItem(`tour:${NAME}`)).toBe("1");
    await userEvent.click(within(second).getByRole("button", { name: "Back" }));
    await expect(await page.findByRole("dialog", { name: "Numbers of the month" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(args.onEnd).toHaveBeenCalled());
    await expect(page.queryByRole("dialog")).toBeNull();
    await expect(sessionStorage.getItem(`tour:${NAME}`)).toBeNull();
  },
};

/** "Next" opens the page of the step and waits for its element there. */
export const NextPage: Story = {
  beforeEach: atStep(1),
  play: async ({ canvasElement }) => {
    const page = body(canvasElement);
    const box = await page.findByRole("dialog", { name: "The next step" });
    await userEvent.click(within(box).getByRole("button", { name: "Next" }));
    await expect(await page.findByRole("heading", { name: "Page /calendar" })).toBeVisible();
    const last = await page.findByRole("dialog", { name: "The calendar" });
    await expect(last).toHaveTextContent("3 of 3");
    await expect(within(last).queryByRole("button", { name: "Next" })).toBeNull();
  },
};

/** On another page the box is small and offers to continue. */
export const Away: Story = {
  beforeEach: atStep(0),
  play: async ({ canvasElement }) => {
    const page = body(canvasElement);
    await page.findByRole("dialog", { name: "Numbers of the month" });
    await userEvent.click(page.getByRole("button", { name: "Other page" }));
    const small = await page.findByRole("region", { name: "Tour" });
    await expect(small).toHaveTextContent("The tour waits at step 1 of 3.");
    await userEvent.click(within(small).getByRole("button", { name: "Continue the tour" }));
    await expect(await page.findByRole("dialog", { name: "Numbers of the month" })).toBeVisible();
  },
};

/** Without its element the box appears in the middle of the page after the wait, and the tour goes on. */
export const ElementMissing: Story = {
  args: { steps: [{ target: "not-on-the-page", title: "A part that moved", body: "The tour goes on without it." }, STEPS[0]] },
  beforeEach: atStep(0),
  play: async ({ canvasElement }) => {
    const page = body(canvasElement);
    const box = await page.findByRole("dialog", { name: "A part that moved" }, { timeout: TOUR_WAIT_MS * 2 });
    await userEvent.click(within(box).getByRole("button", { name: "Next" }));
    await expect(await page.findByRole("dialog", { name: "Numbers of the month" })).toBeVisible();
  },
};

/** On a phone the box is a sheet at the bottom of the screen. */
export const Phone: Story = {
  beforeEach: atStep(1),
  globals: { viewport: { value: "phone", isRotated: false } },
  play: async ({ canvasElement }) => {
    const page = body(canvasElement);
    const box = await page.findByRole("dialog", { name: "The next step" });
    await expect(window.innerWidth).toBe(PHONE_WIDTH);
    await waitFor(() => expect(Math.round(box.getBoundingClientRect().bottom)).toBe(window.innerHeight));
    await expect(Math.round(box.getBoundingClientRect().width)).toBe(PHONE_WIDTH);
  },
};
