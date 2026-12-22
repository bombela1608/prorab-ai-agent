import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent, within } from "storybook/test";
import { GraphQLProvider } from "@/ui/data/client";
import { ShellProvider } from "@/ui/data/shell";
import { ToastProvider } from "@/ui/toast";
import type { ReadinessFacts } from "./assistant-parts";
import { AssistantView, type Agent } from "./assistant-view";

// The AI assistant of a company (PILOT-F3.2) in its states, checked with axe by `npm run test:stories`.

const AGENT: Agent = { id: "agent-1", version: 3, name: "Mia", enabled: true, tone: "friendly", operatingHours: { mode: "always" }, instructions: "Ask for the address before you offer a time." };
const LINKS = { knowledge: "/t/alpha/settings/knowledge", website: "/t/alpha/settings/assistant/website", services: "/t/alpha/services", locations: "/t/alpha/settings/locations" };
const READY: ReadinessFacts = { services: [{ name: "AC repair", priced: true, place: "CUSTOMER" }], openingHours: true, documents: 2 };
const NEW_COMPANY: ReadinessFacts = { services: [], openingHours: false, documents: 0 };

/** Answers every save as the API would: the agent with the input applied and the next version. */
function answeringSaves() {
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    const { operationName, variables } = JSON.parse(String(init?.body)) as { operationName?: string; variables: { input: Partial<Agent>; version: number } };
    if (operationName === "AssistantTry") {
      // The test chat says which settings it got, so a story can see the unsaved form is used.
      const aiTry = { __typename: "AiTry", body: `I am ${variables.input.name}, and my tone is ${variables.input.tone}.`, handoffReason: null, citations: [], proposal: null };
      return new Response(JSON.stringify({ data: { aiAgentTry: { __typename: "AiTryPayload", aiTry, errors: [] } } }), { headers: { "content-type": "application/json" } });
    }
    const aiAgent = { __typename: "AiAgent", ...AGENT, ...variables.input, version: variables.version + 1 };
    return new Response(JSON.stringify({ data: { aiAgentSave: { __typename: "AiAgentPayload", aiAgent, errors: [] } } }), { headers: { "content-type": "application/json" } });
  };
  return () => {
    globalThis.fetch = original;
  };
}

function Page({ agent, running, readiness = null, canManage }: { agent: Agent; running: number | null; readiness?: ReadinessFacts | null; canManage: boolean }) {
  return (
    <ShellProvider value={{ slug: "alpha", memberId: "member-1", tenantStatus: "ACTIVE", permissions: ["ai.read", "ai.manage"] }}>
      <GraphQLProvider slug="alpha">
        <ToastProvider>
          <AssistantView agent={agent} running={running} results={{ conversations: 42, solvedAlone: 29 }} readiness={readiness} canManage={canManage} links={LINKS} timeZone="America/Los_Angeles" />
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

/** Off with everything AI needs: no list, and one click turns it on without a question. */
export const Off: Story = {
  args: { agent: { ...AGENT, enabled: false }, running: 0, readiness: READY },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText("People answer all conversations.")).toBeVisible();
    await expect(canvas.queryByRole("heading", { name: "Before you turn on AI" })).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Turn on AI" }));
    await expect(await canvas.findByRole("heading", { name: "AI is on" })).toBeVisible();
    await expect(within(canvasElement.ownerDocument.body).queryByRole("dialog")).toBeNull();
  },
};

/**
 * A new company (PILOT-F3.4): the list names what is missing, each with the page that fixes it. Turning on asks first
 * and names the missing items; AI is then on, and the list goes.
 */
export const NewCompany: Story = {
  args: { agent: { ...AGENT, enabled: false, instructions: null }, running: 0, readiness: NEW_COMPANY },
  play: async ({ canvas, canvasElement }) => {
    const list = within(canvas.getByRole("region", { name: "Before you turn on AI" }));
    await expect(list.getAllByRole("listitem")).toHaveLength(4);
    await expect(list.getByText("Add the services you offer, each with its price.")).toBeVisible();
    await expect(list.getByText("Set the days and hours when you are open.")).toBeVisible();
    await expect(list.getByRole("link", { name: "Open locations" })).toHaveAttribute("href", "/t/alpha/settings/locations");
    await expect(list.getByRole("link", { name: "Open knowledge" })).toHaveAttribute("href", "/t/alpha/settings/knowledge");

    await userEvent.click(canvas.getByRole("button", { name: "Turn on AI" }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole("dialog", { name: "Turn on AI with something missing?" }));
    await expect(
      dialog.getByText("AI can answer, but it hands more questions to people until you add: services with prices, where each service happens, opening hours, a document or instructions."),
    ).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Turn on anyway" }));
    await expect(await canvas.findByRole("heading", { name: "AI is on" })).toBeVisible();
    await expect(canvas.queryByRole("region", { name: "Before you turn on AI" })).toBeNull();
  },
};

/** Services without a price are named, three at most; done items say what is there. */
export const SomeMissing: Story = {
  args: {
    agent: { ...AGENT, enabled: false },
    running: 0,
    readiness: { ...READY, services: ["Window cleaning", "Gutters", "Roof check", "Lawn", "Snow"].map((name, index) => ({ name, priced: index === 0, place: index < 2 ? "CUSTOMER" : "LOCATION" })) },
  },
  play: async ({ canvas }) => {
    const list = within(canvas.getByRole("region", { name: "Before you turn on AI" }));
    await expect(list.getByText("Without a price: Gutters, Roof check, Lawn and 1 more.")).toBeVisible();
    await expect(list.getByText("2 at the customer's address, 3 at your location. Check that each one is right.")).toBeVisible();
    await expect(list.getByText("AI has a document or your instructions to answer from.")).toBeVisible();
  },
};

/** Instructions count as knowledge: saving them takes the last missing item off the list. */
export const WritingInstructions: Story = {
  args: { agent: { ...AGENT, enabled: false, instructions: null }, running: 0, readiness: { ...READY, documents: 0 } },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("region", { name: "Before you turn on AI" })).toBeVisible();
    await userEvent.type(canvas.getByLabelText(/^Instructions/), "Ask for the address first.");
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findByText("The assistant is saved.")).toBeVisible();
    await expect(canvas.queryByRole("region", { name: "Before you turn on AI" })).toBeNull();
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


/** The test chat answers with the settings in the form, before they are saved. */
export const TestChatUsesTheForm: Story = {
  play: async ({ canvas }) => {
    await userEvent.selectOptions(canvas.getByLabelText(/^Tone/), "Formal");
    await userEvent.clear(canvas.getByLabelText(/^Name/));
    await userEvent.type(canvas.getByLabelText(/^Name/), "Dina");
    await userEvent.type(canvas.getByLabelText("Question of a customer"), "Hello?");
    await userEvent.click(canvas.getByRole("button", { name: "Send" }));
    await expect(await canvas.findByText("I am Dina, and my tone is formal.")).toBeVisible();
  },
};

/** A person who may not change the assistant has no test chat. */
export const ReadOnlyHasNoTestChat: Story = {
  args: { canManage: false },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("heading", { name: "Test chat" })).toBeNull();
  },
};
