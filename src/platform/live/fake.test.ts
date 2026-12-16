import { liveUpdatesContract } from "./contract";
import { createFakeLiveUpdates } from "./fake";

const live = createFakeLiveUpdates();

liveUpdatesContract("fake", () => live);
