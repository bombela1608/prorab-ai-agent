import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { Button } from "./button";
import { ToastProvider, useToast, type ToastInput } from "./toast";

function Trigger(toast: ToastInput) {
  const show = useToast();
  return <Button onClick={() => show(toast)}>Show toast</Button>;
}

function Demo(toast: ToastInput) {
  return (
    <ToastProvider>
      <Trigger {...toast} />
    </ToastProvider>
  );
}

const meta = { component: Demo, args: { message: "Dina Roy is saved." } } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

async function press({ canvas }: { canvas: { getByRole: (role: string, options: { name: string }) => HTMLElement } }) {
  canvas.getByRole("button", { name: "Show toast" }).click();
}

export const Success: Story = { args: { tone: "success" }, play: press };
export const WithUndo: Story = { args: { tone: "success", message: "The visit is moved to 10:00.", undo: () => undefined }, play: press };
export const Danger: Story = { args: { tone: "danger", message: "This could not be saved. Reference: 0196…" }, play: press };
