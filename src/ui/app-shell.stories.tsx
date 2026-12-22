import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, screen, userEvent, within } from "storybook/test";
import { AppShell } from "./app-shell";
import { Button } from "./button";
import { MenuCountsProvider, useSetMenuCount } from "./data/menu-counts";
import { INBOX_MENU_KEY, staffMenu } from "./menu";
import { NotificationBell } from "./notification-bell";
import { PageHeader } from "./page-header";
import { SearchDialog } from "./search-dialog";

const everything = () => true;

const meta = {
  component: AppShell,
  parameters: { layout: "fullscreen", nextjs: { navigation: { pathname: "/t/alpha/team/employees" } } },
  args: {
    menu: staffMenu("alpha", everything),
    tenant: { name: "Alpha Home Services LLC", slug: "alpha", status: "ACTIVE" },
    member: { name: "Dana Brooks", email: "dana@alpha.example" },
    companies: [
      { slug: "alpha", name: "Alpha Home Services LLC" },
      { slug: "beta", name: "Beta Cleaning Co" },
    ],
    search: <SearchDialog find={async () => ({ kind: "ok", groups: [] })} pages={[]} recent={[]} minChars={2} />,
    notifications: <NotificationBell unread={2} items={null} onChoose={() => undefined} settingsHref="/t/alpha/me/notifications" />,
    notificationSettingsHref: "/t/alpha/me/notifications",
    children: <PageHeader title="Employees" />,
  },
} satisfies Meta<typeof AppShell>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Desktop: Story = {};
export const OneCompany: Story = { args: { companies: [{ slug: "alpha", name: "Alpha Home Services LLC" }] } };
export const ReadOnly: Story = { args: { tenant: { name: "Alpha Home Services LLC", slug: "alpha", status: "READ_ONLY" } } };
export const Phone: Story = { globals: { viewport: { value: "phone" } } };
const DEMO = { name: "Bright Home Services", slug: "bright-home", status: "ACTIVE", isDemo: true };
/** The demo company shows the demo banner on every page instead of the banner of a read-only company. */
export const Demo: Story = {
  args: { tenant: DEMO, companies: [], websiteUrl: "https://prorabagent.com/" },
  play: async ({ canvas }) => {
    const banner = canvas.getByRole("region", { name: "Demo" });
    await expect(banner).toHaveTextContent("Demo of an invented company. Changes are switched off.");
    await expect(within(banner).getByRole("button", { name: "Create your company" })).toBeEnabled();
    await expect(within(banner).getByRole("button", { name: "Leave the demo" })).toBeEnabled();
  },
};
export const DemoPhone: Story = { args: Demo.args, globals: { viewport: { value: "phone" } } };

const LOADED = { [INBOX_MENU_KEY]: 2 };

/** Stands in for the inbox or the bell, which count the waiting conversations again while the page stays open. */
function CountAgain() {
  const setMenuCount = useSetMenuCount();
  return <Button onClick={() => setMenuCount(INBOX_MENU_KEY, 5)}>Count again</Button>;
}

/** #164: a number counted again on the page replaces the one of the page load in the menu. */
export const LiveCount: Story = {
  args: { menu: staffMenu("alpha", everything, LOADED), children: <CountAgain /> },
  render: (args) => (
    <MenuCountsProvider loaded={LOADED}>
      <AppShell {...args} />
    </MenuCountsProvider>
  ),
  play: async () => {
    const menu = screen.getAllByRole("navigation", { name: "Main menu" })[0];
    await expect(within(menu).getByRole("link", { name: /Inbox/ })).toHaveTextContent("2");
    await userEvent.click(screen.getByRole("button", { name: "Count again" }));
    await expect(within(menu).getByRole("link", { name: /Inbox/ })).toHaveTextContent("5");
  },
};
