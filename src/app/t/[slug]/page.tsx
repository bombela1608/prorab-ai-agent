import { notFound, redirect } from "next/navigation";
import { ShellDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { firstPage } from "@/ui/menu";

/** Leads to the first page of the person. MVP-F3 makes this the start page. */
export default async function CompanyStart({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const context = await requireStaff(slug);
  const { me } = await runOperation(context, ShellDocument, {});
  const has = new Set(me.role.permissions.map((entry) => entry.permission));
  const page = firstPage(slug, me.role.key, (permission) => has.has(permission));
  if (!page) notFound();
  redirect(page);
}
