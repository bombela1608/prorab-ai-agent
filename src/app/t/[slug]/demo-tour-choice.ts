import type { TourName } from "@/app/demo/tours";

/** The office tour starts with the numbers of the month, which need this permission; the owner of the demo has it. */
const OFFICE_PERMISSION = "report.read";
/** The phone tour shows the visits of the person, as the specialist of the demo sees them. */
const PHONE_PERMISSION = "work.perform";

/** The tour of the demo for the permissions of the person: the office tour, else the phone tour, else none. */
export function tourOfPermissions(has: ReadonlySet<string>): TourName | null {
  if (has.has(OFFICE_PERMISSION)) return "office";
  if (has.has(PHONE_PERMISSION)) return "phone";
  return null;
}
