import type { Metadata } from "next";
import { EmployeesDocument } from "@/generated/graphql/staff";
import { requireStaff, runOperation } from "@/platform/pages";
import { t } from "@/ui/messages";
import { PageHeader } from "@/ui/page-header";
import { BackToStart } from "../../back-to-start";
import { AddEmployeeButton } from "./add-employee-button";
import { EmployeesView } from "./employees-view";

export const metadata: Metadata = { title: t("employees.title") };

/** The sample page of docs/ui/README.md#sample-page: every later page copies its structure. */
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
  const first = await runOperation(context, EmployeesDocument, { search: text });

  return (
    <>
      <BackToStart />
      <PageHeader title={t("employees.title")} actions={<AddEmployeeButton />} />
      <EmployeesView initial={first.employees} search={text} />
    </>
  );
}
