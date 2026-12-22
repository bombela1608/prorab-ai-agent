import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent } from "storybook/test";
import { ActionButton } from "./action-button";
import type { Outcome } from "./data/outcome";
import { ShellProvider } from "./data/shell";
import { ToastProvider } from "./toast";

function Demo({ answer, confirm, disabledReason }: { answer: Outcome<unknown>; confirm?: boolean; disabledReason?: string }) {
  return (
    <ToastProvider>
      <ActionButton
        tone="primary"
        run={async () => answer}
        successMessage="The order is confirmed."
        disabledReason={disabledReason}
        confirm={confirm ? { title: "Cancel order SO-512?", consequence: "The held visit is given free.", confirmLabel: "Cancel order", destructive: true } : undefined}
      >
        {confirm ? "Cancel order" : "Confirm order"}
      </ActionButton>
    </ToastProvider>
  );
}

const meta = { component: Demo, args: { answer: { kind: "ok", value: null } } } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

const press = async ({ canvas }: { canvas: { getAllByRole: (role: string) => HTMLElement[] } }) => {
  canvas.getAllByRole("button")[0].click();
};

export const Default: Story = {};
export const Done: Story = { play: press };
export const Pending: Story = { args: { answer: new Promise<never>(() => undefined) as unknown as Outcome<unknown> }, play: press };
export const Refused: Story = {
  args: { answer: { kind: "refused", errors: [{ code: "INVALID_TRANSITION", reason: null, message: "The order is already confirmed." }], current: null } },
  play: press,
};
export const ApprovalNeeded: Story = { args: { answer: { kind: "refused", errors: [{ code: "APPROVAL_REQUIRED", message: "Needs approval" }], current: null } }, play: press };
export const Conflict: Story = { args: { answer: { kind: "refused", errors: [{ code: "CONFLICT", reason: "version_old", message: "Changed" }], current: { version: 2 } } }, play: press };
export const WithConfirmation: Story = { args: { confirm: true }, play: press };
/** In the demo every change stays visible and is disabled, with the reason of the demo. */
export const InTheDemo: Story = {
  render: (args) => (
    <ShellProvider value={{ slug: "bright-home", memberId: "member-1", tenantStatus: "ACTIVE", isDemo: true, permissions: [] }}>
      <Demo {...args} />
    </ShellProvider>
  ),
  play: async ({ canvas }) => {
    const button = canvas.getByRole("button", { name: /Confirm order/ });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription(/Changes are switched off in the demo\./);
  },
};
export const DisabledWithReason: Story = { args: { disabledReason: "The order has no held visit." } };

/** A run that throws, such as an answer that is no JSON, ends the busy state and says so (#172). */
export const RunThrows: Story = {
  render: () => (
    <ToastProvider>
      <ActionButton
        tone="primary"
        run={async () => {
          throw new SyntaxError("Unexpected token <");
        }}
      >
        Confirm order
      </ActionButton>
    </ToastProvider>
  ),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Confirm order" }));
    await expect(await canvas.findByText("Something went wrong on our side.")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Confirm order" })).not.toHaveAttribute("aria-busy", "true");
  },
};
