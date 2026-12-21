// What the live blocks of the first screen listen to (PILOT-F7.D26), apart from the client component, so the page on the
// server can choose it.

/** What the person may listen to; each feed is one open subscription. */
export interface LiveFeeds {
  conversations: boolean;
  visits: boolean;
  notices: boolean;
}

/** The feeds a person gets: those whose blocks they may see. Waiting and Needs attention, Today, and My tasks. */
export function liveFeeds(can: (permission: string) => boolean): LiveFeeds {
  return {
    conversations: can("conversation.read"),
    visits: can("schedule.read"),
    notices: can("task.read"),
  };
}
