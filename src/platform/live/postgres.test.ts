import { afterAll, inject } from "vitest";
import { liveUpdatesContract } from "./contract";
import { createPostgresLiveUpdates } from "./postgres";

const live = createPostgresLiveUpdates(inject("databaseUrl"));

afterAll(async () => {
  await live.close();
});

liveUpdatesContract("postgres", () => live);
