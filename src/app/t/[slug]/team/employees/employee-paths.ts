// Addresses of the employees page of MVP-F1, without React, so server components link to an employee too.

/** URL parameter that opens an employee: `new`, or the id of the employee. */
export const EMPLOYEE_PARAM = "employee";

/** The employees page with the employee found by name and open, so the row is on the first page of the list. */
export const employeeHref = (slug: string, employee: { id: string; fullName: string }) =>
  `/t/${encodeURIComponent(slug)}/team/employees?${new URLSearchParams({ search: employee.fullName, [EMPLOYEE_PARAM]: employee.id }).toString()}`;
