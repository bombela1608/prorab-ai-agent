import type { Metadata } from "next";
import { NotificationPreferencesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { NotificationSettingsView } from "./notification-settings";

export const metadata: Metadata = { title: t("notifications.pageTitle") };

/** The notification settings of the person: the topics of their role on the page and by email. Cost: one operation. */
export default async function NotificationSettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug, "self.read");
  const { notificationPreferences } = await runOperation(context, NotificationPreferencesDocument, {});
  return <NotificationSettingsView initial={notificationPreferences} />;
}
