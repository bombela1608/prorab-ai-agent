import { DashboardLocationsDocument } from "@/generated/graphql/staff";
import { runOperation, type StaffContext } from "@/platform/pages";
import { locationChoice } from "./calendar/calendar-paths";

/**
 * The locations a list offers as a filter, as the dashboard offers them (#433): those of the company that are not
 * archived, narrowed to the person's own. Cost: `DashboardLocations`, one query.
 */
export async function listLocations(context: StaffContext): Promise<{ id: string; name: string }[]> {
  if (!context.session.can("location.read")) return [];
  const offered = await runOperation(context, DashboardLocationsDocument, {});
  const own = offered.me.locations.map((entry) => entry.id);
  return locationChoice(
    offered.locations.nodes.filter((location) => !location.archivedAt),
    null,
    own,
  ).shown.map(({ id, name }) => ({ id, name }));
}
