import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent } from "storybook/test";
import { z } from "zod";
import { CLOSED_EVERY_DAY } from "@/modules/company/business-hours";
import { Form } from "./form";
import { ScheduleField, scheduleSchema, type ScheduleValue } from "./schedule-field";

const schema = z.object({ hours: scheduleSchema });
const WORKDAY = [{ from: "08:00", to: "18:00" }];
const OPEN: ScheduleValue = {
  weekly: { mon: WORKDAY, tue: WORKDAY, wed: WORKDAY, thu: WORKDAY, fri: [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "18:00" }], sat: [{ from: "09:00", to: "14:00" }], sun: [] },
  exceptions: [{ date: "2026-12-25", name: "Christmas", hours: [] }],
};

function Schedule({ value }: { value: ScheduleValue }) {
  return (
    <Form id="schedule" schema={schema} defaultValues={{ hours: value }} submit={async () => ({ kind: "ok", value: null })}>
      <ScheduleField name="hours" label="Opening hours" hint="Visits can be booked only within these hours." />
    </Form>
  );
}

const meta = { component: Schedule, args: { value: OPEN } } satisfies Meta<typeof Schedule>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The heading and the hint below it do not overlap (#257). */
export const Default: Story = {
  play: async ({ canvas }) => {
    const heading = canvas.getByText("Opening hours").getBoundingClientRect();
    const hint = canvas.getByText("Visits can be booked only within these hours.").getBoundingClientRect();
    await expect(hint.top).toBeGreaterThanOrEqual(heading.bottom);
  },
};
export const ClosedEveryDay: Story = { args: { value: CLOSED_EVERY_DAY } };
/** Overlapping hours are refused at the field when it is left. */
export const Overlap: Story = {
  play: async ({ canvas }) => {
    const from = canvas.getByLabelText("Friday, hours 2: From");
    await userEvent.clear(from);
    await userEvent.type(from, "11:00");
    await userEvent.tab();
    await expect(await canvas.findByText("These hours overlap other hours of the same day.")).toBeVisible();
  },
};
export const Phone: Story = { globals: { viewport: { value: "phone" } } };
