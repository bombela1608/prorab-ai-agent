import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, screen, userEvent, waitFor } from "storybook/test";
import type { Outcome } from "@/ui/data/outcome";
import { TaskDrawer } from "./task-drawer";

// The form of a task (PILOT-F9) in its states, checked with axe by `npm run test:stories`.

const people = [
  { id: "me", name: "Dana Hill" },
  { id: "rita", name: "Rita Gomez" },
];

const task = { id: "t1", version: 2, title: "Call back about the price", subject: { type: "LEAD" as const, id: "l1", label: "J. Stone" }, assignee: { id: "rita", name: "Rita Gomez" }, dueAt: "2026-12-20T17:00:00Z", doneAt: null, createdAt: "2026-12-18T10:00:00Z" };

const meta = {
  title: "Tasks/Form",
  component: TaskDrawer,
  args: {
    task: null,
    subject: { type: "CUSTOMER", id: "c1" },
    people,
    memberId: "me",
    zone: "America/Los_Angeles",
    save: fn(async (): Promise<Outcome<unknown>> => ({ kind: "ok", value: task })),
    onClose: fn(),
    onSaved: fn(),
  },
} satisfies Meta<typeof TaskDrawer>;
export default meta;
type Story = StoryObj<typeof meta>;

/** A new task on a record is for the person unless they choose another; the due time is in the zone of the company. */
export const New: Story = {
  play: async ({ args }) => {
    await userEvent.type(await screen.findByLabelText(/^Task/), "Bring the keys");
    await userEvent.type(screen.getByLabelText(/^Due/), "2026-12-24T09:30");
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    await waitFor(() => expect(args.save).toHaveBeenCalled());
    await expect(args.save).toHaveBeenCalledWith(
      { id: null, version: null, input: { title: "Bring the keys", subject: { type: "CUSTOMER", id: "c1" }, assigneeId: "me", dueAt: "2026-12-24T17:30:00.000Z" } },
      expect.any(String),
    );
  },
};

/** Changing a task keeps its record, as taskSave replaces every field (#225). */
export const Edit: Story = {
  args: { task, subject: null },
  play: async ({ args }) => {
    await userEvent.selectOptions(await screen.findByLabelText(/^For/), "");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(args.save).toHaveBeenCalled());
    await expect(args.save).toHaveBeenCalledWith(
      { id: "t1", version: 2, input: { title: "Call back about the price", subject: { type: "LEAD", id: "l1" }, assigneeId: null, dueAt: "2026-12-20T17:00:00.000Z" } },
      expect.any(String),
    );
  },
};

/** With the range "own" the person is not asked: every task of theirs is their own. */
export const OwnRange: Story = { args: { people: null } };

export const Loading: Story = { args: { people: "loading" } };

/** A refused title asks to check the fields. */
export const Refused: Story = {
  args: { save: fn(async (): Promise<Outcome<unknown>> => ({ kind: "refused", errors: [{ code: "VALIDATION", reason: "too_long", message: "The title has more than 200 characters.", field: ["input", "title"] }], current: null })) },
  play: async () => {
    await userEvent.type(await screen.findByLabelText(/^Task/), "Bring the keys");
    await userEvent.click(screen.getByRole("button", { name: "Add task" }));
    await expect(await screen.findByText("Check the marked fields.")).toBeVisible();
  },
};

export const Phone: Story = { globals: { viewport: { value: "phone" } } };
