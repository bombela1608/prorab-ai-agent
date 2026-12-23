import type { Transaction } from "@/platform/db";
import { travelFacts, type TravelScope } from "./travel";

// Why visits no longer fit, as Appointment.conflicts shows them (PILOT-B6). A visit never moves because of a new shift,
// skill or address; the calendar marks it instead. Each reason is added here, so the calendar reads them in one place.

/** The visit leaves too little time to travel from the visit before or to the visit after, for one of its employees. */
export const TRAVEL_TIME_CONFLICT = "travel_time";

/** A visit as the checks of its conflicts read it. */
export interface ConflictVisit {
  id: string;
  kind: string;
  addressId: string | null;
  locationId: string;
  startsAt: Date;
  endsAt: Date;
}

/** The facts about visits that the calendar shows: their conflicts, and the minutes of travel to the next visit. */
export interface VisitFit {
  conflicts: string[];
  travelMinutesAfter: number | null;
  /** False while no geocoder is set up: the travel of the visit is not checked. */
  travelChecked: boolean;
}

/**
 * The conflicts of visits and their travel after, by visit id, judged at the clock of the request. Cost: two queries for
 * all visits (travelFacts).
 */
export async function visitFits(tx: Transaction, scope: TravelScope, visits: readonly ConflictVisit[]): Promise<Map<string, VisitFit>> {
  const travel = await travelFacts(tx, scope, visits);
  return new Map(
    visits.map((visit) => {
      const facts = travel.get(visit.id);
      return [visit.id, { conflicts: facts?.tooShort ? [TRAVEL_TIME_CONFLICT] : [], travelMinutesAfter: facts?.minutesAfter ?? null, travelChecked: facts?.checked ?? true }];
    }),
  );
}
