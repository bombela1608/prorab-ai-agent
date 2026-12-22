import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { DemoStart } from "./demo-start";

// The start page of the demo (PILOT-F10) in its states, checked with axe by `npm run test:stories`.

/** Answers the calls of the page as the server would: /auth/sign-out with 204, /auth/demo with `demo`, in turn. */
function answering(...answers: (() => Response)[]) {
  return () => {
    const demo = [...answers];
    const original = globalThis.fetch;
    globalThis.fetch = async (input) => {
      if (String(input) === "/auth/sign-out") return new Response(null, { status: 204 });
      return demo.shift()?.() ?? new Response(null, { status: 500 });
    };
    return () => {
      globalThis.fetch = original;
    };
  };
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const opened = (url: string) => json(200, { url, expires_at: "2026-12-21T14:00:00Z" });
const signedIn = () => json(409, { code: "CONFLICT", reason: "signed_in", title: "You are signed in." });

const meta = {
  component: DemoStart,
  args: { state: "start", signedInAs: null, open: fn() },
} satisfies Meta<typeof DemoStart>;
export default meta;
type Story = StoryObj<typeof meta>;

/** The two roles, each with one sentence and its button; the owner's opens the dashboard. */
export const Start: Story = {
  beforeEach: answering(() => opened("/t/demo")),
  play: async ({ canvas, args }) => {
    await expect(canvas.getByRole("heading", { name: "Try the demo", level: 1 })).toBeVisible();
    await expect(canvas.getByText(/nothing can be changed/)).toBeVisible();
    await expect(canvas.getByRole("heading", { name: "Look as the specialist" })).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Look as the owner" }));
    await waitFor(() => expect(args.open).toHaveBeenCalledWith("/t/demo"));
  },
};

/** After 4 hours the page says that the demo has ended and offers both roles again. */
export const Ended: Story = {
  args: { state: "ended" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("The demo has ended")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Look as the owner" })).toBeEnabled();
  },
};

/** The demo is switched off: no buttons, a link to the sign-up. */
export const Off: Story = {
  args: { state: "off" },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("The demo is not available now")).toBeVisible();
    await expect(canvas.getByRole("link", { name: "Create your company" })).toHaveAttribute("href", "/account/sign-up");
    await expect(canvas.queryAllByRole("button")).toHaveLength(0);
  },
};

/** A real login is signed in: the page asks before signing out, and the chosen role stays. */
export const SignedIn: Story = {
  args: { signedInAs: "anna@company.com" },
  beforeEach: answering(signedIn, () => opened("/t/demo/work")),
  play: async ({ canvas, canvasElement, args }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Look as the specialist" }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole("dialog");
    await expect(dialog).toHaveTextContent("You are signed in as anna@company.com. Sign out to open the demo. Your choice stays.");
    await expect(args.open).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Sign out and open the demo" }));
    await waitFor(() => expect(args.open).toHaveBeenCalledWith("/t/demo/work"));
  },
};

/** The answer failed: the page says so and the buttons stay. */
export const Failed: Story = {
  beforeEach: answering(() => new Response(null, { status: 500 })),
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Look as the owner" }));
    await expect(await canvas.findByText("The demo did not open. Try again.")).toBeVisible();
  },
};
