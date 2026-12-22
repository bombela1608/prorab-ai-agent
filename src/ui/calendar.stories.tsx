import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import { Calendar, type CalendarEvent } from "./calendar";
import { ShellProvider } from "./data/shell";
import { ToastProvider } from "./toast";

const HOURS = [{ from: "08:00", to: "18:00" }];
const event = (id: string, name: string, startsAt: string, endsAt: string): CalendarEvent => ({
  id,
  resourceIds: ["dina"],
  startsAt,
  endsAt,
  label: name,
  name,
  content: <span className="block font-medium">{name}</span>,
  movable: true,
});

const meta = {
  component: Calendar,
  args: {
    view: "day",
    dates: ["2026-12-15"],
    zone: "America/Los_Angeles",
    hours: { weekly: { mon: HOURS, tue: HOURS, wed: HOURS, thu: HOURS, fri: HOURS } },
    resources: [
      { id: "dina", name: "Dina Roy" },
      { id: "lee", name: "Lee Chan" },
    ],
    // 09:00 to 10:00, and one from 22:00 the day before to 02:00.
    events: [event("ac", "Oak Dental", "2026-12-15T17:00:00.000Z", "2026-12-15T18:00:00.000Z"), event("night", "Night shift", "2026-12-15T06:00:00.000Z", "2026-12-15T10:00:00.000Z")],
    blocks: [],
    caption: "Calendar of Tue, Dec 15",
    onOpen: fn(),
    onMove: fn(),
  },
} satisfies Meta<typeof Calendar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Day: Story = {};
export const Week: Story = { args: { view: "week", dates: ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"] } };

/** Space picks a visit up. A click while it is picked up, as Firefox sends when Space is let go, does not open it. */
export const SpaceDoesNotOpen: Story = {
  play: async ({ canvas, args }) => {
    const visit = canvas.getByRole("button", { name: "Oak Dental" });
    visit.focus();
    await userEvent.keyboard(" ");
    visit.click();
    await userEvent.keyboard("{Escape}");
    await expect(args.onOpen).not.toHaveBeenCalled();
  },
};

/** A visit across midnight, picked up and dropped in place on its second day, does not move. */
export const DropInPlace: Story = {
  play: async ({ canvas, args }) => {
    const visit = canvas.getByRole("button", { name: "Night shift" });
    visit.focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard(" ");
    await expect(args.onMove).not.toHaveBeenCalled();
  },
};

/** In the demo a visit can be picked up, but dropped elsewhere it moves nothing, and a message says why. */
export const InTheDemo: Story = {
  render: (args) => (
    <ShellProvider value={{ slug: "bright-home", memberId: "member-1", tenantStatus: "ACTIVE", isDemo: true, permissions: [] }}>
      <ToastProvider>
        <Calendar {...args} />
      </ToastProvider>
    </ShellProvider>
  ),
  play: async ({ canvas, args }) => {
    const visit = canvas.getByRole("button", { name: "Oak Dental" });
    visit.focus();
    await userEvent.keyboard(" ");
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard(" ");
    await expect(args.onMove).not.toHaveBeenCalled();
    // The toast, beside the text that screen readers hear.
    await waitFor(() => expect(screen.getAllByText("Changes are switched off in the demo.").filter((node) => node.checkVisibility()).length).toBeGreaterThan(0));
  },
};
