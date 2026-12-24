import type { Metadata } from "next";
import { EmployeesDocument, SkillsDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { BackToStart } from "../../back-to-start";
import { AddEmployeeButton } from "./add-employee-button";
import { EmployeesView } from "./employees-view";

export const metadata: Metadata = { title: t("employees.title") };

/**
 * The sample page of docs/ui/README.md#sample-page: every later page copies its structure.
 * Cost: `Employees`, and `Skills` for those who may change employees (PILOT-F8.2).
 */
export default async function EmployeesPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const { search } = await searchParams;
  const context = await requireStaff(slug, "employee.read");
  const text = typeof search === "string" && search.trim() ? search.trim() : null;
  const canManage = context.session.can("employee.manage");
  const [first, skills] = await Promise.all([runOperation(context, EmployeesDocument, { search: text }), canManage ? runOperation(context, SkillsDocument, {}) : null]);

  return (
    <>
      <BackToStart />
      <PageHeader title={t("employees.title")} actions={<AddEmployeeButton />} />
      <EmployeesView initial={first.employees} search={text} skills={skills?.skills ?? []} />
    </>
  );
}
