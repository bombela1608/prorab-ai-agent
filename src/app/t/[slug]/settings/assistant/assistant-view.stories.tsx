import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { GraphQLProvider } from "@/ui/data/client";
import { ShellProvider } from "@/ui/data/shell";
import { ToastProvider } from "@/ui/toast";
import { AssistantView, type Agent } from "./assistant-view";

// The AI assistant of a company (PILOT-F3.2) in its states, checked with axe by `npm run test:stories`.

const AGENT: Agent = { id: "agent-1", version: 3, name: "Mia", enabled: true, tone: "friendly", operatingHours: { mode: "always" }, instructions: "Ask for the address before you offer a time." };
const LINKS = { knowledge: "/t/alpha/settings/knowledge", website: "/t/alpha/settings/assistant/website" };

/** Answers every save as the API would: the agent with the input applied and the next version. */
function answeringSaves() {
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const { variables } = JSON.parse(String(init?.body)) as { variables: { input: Partial<Agent>; version: number } };
    const aiAgent = { __typename: "AiAgent", ...AGENT, ...variables.input, version: variables.version + 1 };
    return new Response(JSON.stringify({ data: { aiAgentSave: { __typename: "AiAgentPayload", aiAgent, errors: [] } } }), { headers: { "content-type": "application/json" } });
  };
  return () => {
    globalThis.fetch = original;
  };
}

function Page({ agent, running, canManage }: { agent: Agent; running: number | null; canManage: boolean }) {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: ["ai.read", "ai.manage"] }}>
      <GraphQLProvider slug="alpha">
        <ToastProvider>
          <AssistantView agent={agent} running={running} canManage={canManage} links={LINKS} />
        </ToastProvider>
      </GraphQLProvider>
    </ShellProvider>
  );
}

const meta = { component: Page, args: { agent: AGENT, running: 3, canManage: true }, beforeEach: answeringSaves } satisfies Meta<typeof Page>;
export default meta;
type Story = StoryObj<typeof meta>;

/** On: the page says how many conversations AI answers now, and one click turns it off without a question. */
export const On: Story = {
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByRole("heading", { name: "AI is on" })).toBeVisible();
    await expect(canvas.getByText("AI answers 3 running conversations now. If you turn it off, they go to people.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Turn off AI" }));
    await expect(await canvas.findByRole("heading", { name: "AI is off" })).toBeVisible();
    await expect(canvas.getByText("AI is off. 3 running conversations go to people, and so do new ones.")).toBeVisible();
    // Turning off asks nothing.
    await expect(within(canvasElement.ownerDocument.body).queryByRole("dialog")).toBeNull();
    await expect(canvas.getByRole("button", { name: "Turn on AI" })).toBeVisible();
  },
};

/** One running conversation is named in the singular. */
export const OneRunning: Story = {
  args: { running: 1 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("AI answers 1 running conversation now. If you turn it off, it goes to people.")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Turn off AI" }));
    await expect(await canvas.findByText("AI is off. 1 running conversation goes to people, and so do new ones.")).toBeVisible();
  },
};

/** Off, as every company starts. */
export const Off: Story = {
  args: { agent: { ...AGENT, enabled: false }, running: 0 },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("People answer all conversations.")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Turn on AI" })).toBeVisible();
  },
};

/** Own times show the hours of each weekday; the other modes hide them. */
export const OwnTimes: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("group", { name: "Own times" })).toBeNull();
    await userEvent.selectOptions(canvas.getByLabelText(/^Hours/), "own");
    await expect(await canvas.findByRole("group", { name: "Own times" })).toBeVisible();
    await userEvent.selectOptions(canvas.getByLabelText(/^Hours/), "open");
    await expect(canvas.queryByRole("group", { name: "Own times" })).toBeNull();
  },
};

/** Instructions above 2,000 characters are refused before sending. */
export const LongInstructions: Story = {
  play: async ({ canvas }) => {
    const field = canvas.getByLabelText(/^Instructions/);
    await userEvent.clear(field);
    await userEvent.click(field);
    await userEvent.paste("a".repeat(2001));
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("Use at most 2,000 characters.")).toBeVisible();
  },
};

/** A role without `ai.manage` reads the state and changes nothing. */
export const ReadOnly: Story = {
  args: { canManage: false },
  play: async ({ canvas }) => {
    await expect(canvas.getByText("Only an owner, admin or operations manager can change the assistant.")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};

