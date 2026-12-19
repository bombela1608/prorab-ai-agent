import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { AppShell } from "./app-shell";
import { staffMenu } from "./menu";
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
