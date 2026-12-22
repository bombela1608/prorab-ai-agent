import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { DashboardBlock } from "@/ui/dashboard-block";
import type { AppointmentStatus } from "@/generated/graphql/staff";
import { TodayVisits } from "./today-visits";

// The Today block of the dashboard with its switch List | By crew (PILOT-F7.D14) in its states: data, empty, loading and
// failed. Three employees with four visits; two of Ana's overlap, and one visit has no one yet.

const DATE = "2026-12-20";
const ZONE = "America/Chicago";
const WEEKDAY = [{ from: "08:00", to: "18:00" }];
const location = { id: "l1", timeZone: ZONE, businessHours: { weekly: { sun: WEEKDAY, mon: WEEKDAY, tue: WEEKDAY, wed: WEEKDAY, thu: WEEKDAY, fri: WEEKDAY, sat: WEEKDAY }, exceptions: [] } };
const ana = { id: "e1", fullName: "Ana Diaz" };
const ben = { id: "e2", fullName: "Ben Cole" };
const cy = { id: "e3", fullName: "Cy Moss" };
/** A visit from `from` to `to`, hours in Chicago (UTC-6 in December). */
const visit = (id: string, from: number, to: number, customer: string, service: string, status: AppointmentStatus, assignees: { id: string; fullName: string }[]) => ({
  id,
  startsAt: `${DATE}T${String(from + 6).padStart(2, "0")}:00:00.000Z`,
  endsAt: `${DATE}T${String(to + 6).padStart(2, "0")}:00:00.000Z`,
  status,
  order: { id: `o${id}`, customer: { displayName: customer }, lines: [{ description: service, catalogItem: { name: service } }] },
  assignees,
  location,
});
const VISITS = [
  visit("v1", 9, 11, "Jane Stone", "Leak repair", "SCHEDULED", [ana]),
  visit("v2", 10, 12, "Kim Park", "Boiler check", "EN_ROUTE", [ana]),
  visit("v3", 13, 14, "Rachel Moss", "Pipe check", "SCHEDULED", [ben]),
  visit("v4", 15, 17, "Tom Hale", "Drain cleaning", "SCHEDULED", [cy]),
  visit("v5", 16, 17, "Lena Ruiz", "Faucet", "HELD", []),
];

function Today({ visits, state = "ready" }: { visits: typeof VISITS; state?: "ready" | "loading" | "error" }) {
  return (
    <DashboardBlock title="Today's visits" href="/t/alpha/calendar" state={state} empty={visits.length === 0 ? { text: "No visits today" } : null} size="tall">
      <TodayVisits visits={visits} total={visits.length} date={DATE} zone={ZONE} caption="Today, December 20" slug="alpha" />
    </DashboardBlock>
  );
}

const meta = { component: Today, args: { visits: VISITS } } satisfies Meta<typeof Today>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ByCrew: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "By crew" }));
    await expect(canvas.getByRole("button", { name: "By crew" })).toHaveAttribute("aria-pressed", "true");
    const lanes = within(canvas.getByRole("list", { name: "Visits by crew" }));
    for (const name of ["Ana Diaz", "Ben Cole", "Cy Moss", "No one yet"]) await expect(lanes.getByRole("heading", { name })).toBeVisible();
    // Each visit opens in the calendar, from a bar at 1280 px or a row on a phone: whichever shows.
    const jane = canvas.getAllByRole("link", { name: /Jane Stone/ }).find((link) => link.checkVisibility())!;
    await expect(jane).toHaveAttribute("href", "/t/alpha/calendar?visit=v1");
    await expect(jane).toHaveAccessibleName(/09:00–11:00 · Jane Stone · Leak repair/);
  },
};

export const AsList: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "List" }));
    await expect(canvas.getByRole("table")).toBeVisible();
    await expect(canvas.getAllByRole("row")).toHaveLength(VISITS.length + 1);
  },
};

export const Empty: Story = {
  args: { visits: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No visits today")).toBeVisible();
    await expect(canvas.queryByRole("button", { name: "By crew" })).toBeNull();
  },
};

export const Loading: Story = { args: { state: "loading" } };

export const Failed: Story = {
  args: { state: "error" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText("Today's visits could not be loaded.")).toBeVisible();
  },
};
