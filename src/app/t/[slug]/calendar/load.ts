import { CalendarEmployeesDocument, type CalendarEmployeesQuery } from "@/generated/graphql/staff";
import { runOperation, type StaffContext } from "@/platform/pages";

/** Every employee of the company, 100 per request. The calendar and the time off page need all of them. */
export async function allEmployees(context: StaffContext) {
  const employees: CalendarEmployeesQuery["employees"]["nodes"][number][] = [];
  let after: string | null = null;
  do {
    const page: CalendarEmployeesQuery = await runOperation(context, CalendarEmployeesDocument, { after });
    employees.push(...page.employees.nodes);
    after = page.employees.pageInfo.hasNextPage ? page.employees.pageInfo.endCursor : null;
  } while (after);
  return employees;
}
