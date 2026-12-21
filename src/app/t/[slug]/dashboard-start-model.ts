import type { GettingStartedQuery } from "@/generated/graphql/staff";

// The rule of the card Getting started (PILOT-F7.D19) that the page, a server component, and the card both use; it is
// not in the card's "use client" file, whose functions the server cannot call.

export type GettingStartedCard = GettingStartedQuery["gettingStarted"];

/** True when the card is shown: it failed to load, or the person did not hide it and a step is still open. */
export function showsGettingStarted(card: GettingStartedCard | null): boolean {
  return card === null || (!card.hidden && card.steps.some((step) => !step.done));
}
