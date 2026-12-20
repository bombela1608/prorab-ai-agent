import { FROM_PARAM } from "../start-paths";

/** The id in /services/[id] of a service that does not exist yet. */
export const NEW_SERVICE = "new";
/** URL parameter that shows archived services too. */
export const ARCHIVED_PARAM = "archived";

/** URL parameters of the list that go along to a service and back: the way to the start page and "Show archived" (#167). */
const KEPT_PARAMS = [FROM_PARAM, ARCHIVED_PARAM];

/** "?from=start&archived=1" of the parameters to keep, or "" without them. */
export function keptQuery(params: { get(name: string): string | null }): string {
  const kept = new URLSearchParams();
  for (const name of KEPT_PARAMS) {
    const value = params.get(name);
    if (value) kept.set(name, value);
  }
  const query = kept.toString();
  return query ? `?${query}` : "";
}
