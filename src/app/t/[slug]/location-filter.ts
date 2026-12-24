import { selectFilter, type FilterDefinition } from "@/ui/filter-bar";
import { t } from "@/ui/messages";
import { LOCATION_FILTER_PARAM } from "./list-filters";

/** The location filter of a list (#433), or none when the person has one location only. */
export function locationFilters(locations: readonly { id: string; name: string }[]): FilterDefinition[] {
  if (locations.length < 2) return [];
  return [selectFilter(LOCATION_FILTER_PARAM, t("lists.location"), t("lists.allLocations"), locations.map((location) => ({ value: location.id, label: location.name })))];
}
