import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn } from "storybook/test";
import { ApprovalNotice, ReasonForm } from "./quote-approval";

const meta: Meta<typeof ApprovalNotice> = { component: ApprovalNotice, args: { number: "Q-1012", status: "PENDING_APPROVAL", approval: null } };
export default meta;
type Story = StoryObj<typeof ApprovalNotice>;

const request = { id: "0196f000-0000-7000-8000-0000000000d1", decision: null, comment: null, decidedAt: null, decidedBy: null };

/** A quote that waits names the people who can approve it. */
export const WaitsForApprovers: Story = {
  args: { approval: { ...request, approvers: [{ id: "m1", name: "Ana Diaz" }, { id: "m2", name: "Ben Ray" }] } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Quote Q-1012 waits for approval by Ana Diaz or Ben Ray before it goes to the customer.")).toBeVisible();
  },
};

/** Without a request to read, it names the roles. */
export const WaitsWithoutNames: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByText(/^Quote Q-1012 waits for approval\. An owner or admin/)).toBeVisible();
  },
};

/** The author reads who sent the draft back, and why. */
export const SentBack: Story = {
  args: {
    status: "DRAFT",
    approval: { ...request, decision: "REJECTED", comment: "Keep the discount within 10%.", decidedAt: "2026-12-21T18:00:00Z", decidedBy: { id: "m1", name: "Ana Diaz" }, approvers: [] },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Ana Diaz sent the quote back")).toBeVisible();
    await expect(canvas.getByText("Keep the discount within 10%.")).toBeVisible();
  },
};

/** An approved and sent quote says nothing more about the approval. */
export const Approved: Story = {
  args: { status: "SENT", approval: { ...request, decision: "APPROVED", decidedAt: "2026-12-21T18:00:00Z", decidedBy: { id: "m1", name: "Ana Diaz" }, approvers: [] } },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.textContent).toBe("");
  },
};

/** The note of an acceptance by phone is needed: an empty one is refused at the field, a written one is sent trimmed. */
export const AcceptByPhone: StoryObj<typeof ReasonForm> = {
  render: (args) => <ReasonForm {...args} />,
  args: { label: "How did the customer agree?", hint: "For example: \"Called on Monday, agreed to the total.\"", submit: "Record the acceptance", max: 2000, pending: false, onSubmit: fn(), onCancel: fn() },
  play: async ({ canvas, args, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Record the acceptance" }));
    const note = canvas.getByRole("textbox", { name: "How did the customer agree?" });
    await expect(note).toHaveAttribute("aria-invalid", "true");
    await expect(note).toHaveAccessibleDescription(/Fill this in\./);
    await expect(args.onSubmit).not.toHaveBeenCalled();
    await userEvent.type(note, "  Called on Monday, agreed to the total.  ");
    await userEvent.click(canvas.getByRole("button", { name: "Record the acceptance" }));
    await expect(args.onSubmit).toHaveBeenCalledWith("Called on Monday, agreed to the total.");
    await userEvent.click(canvas.getByRole("button", { name: "Cancel" }));
    await expect(args.onCancel).toHaveBeenCalled();
  },
};
