import type { Metadata } from "next";
import { MemberChoicesDocument, MemberChoicesMoreDocument, MembersDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { InviteButton } from "./invite-button";
import { allChoices } from "./members-shared";
import { MembersView } from "./members-view";

export const metadata: Metadata = { title: t("members.title") };

/**
 * The logins of the company: invite, send again, withdraw, change the role, suspend, restore and remove.
 * Cost: two operations, `Members` and `MemberChoices`.
 */
export default async function MembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const { search } = await searchParams;
  const context = await requireStaff(slug, "member.read");
  const text = typeof search === "string" && search.trim() ? search.trim() : null;
  const [first, choices] = await Promise.all([
    runOperation(context, MembersDocument, { search: text }),
    allChoices(
      () => runOperation(context, MemberChoicesDocument, {}),
      (variables) => runOperation(context, MemberChoicesMoreDocument, variables),
    ),
  ]);

  return (
    <>
      <PageHeader title={t("members.title")} actions={<InviteButton />} />
      <MembersView initial={first.members} search={text} choices={choices} />
    </>
  );
}

