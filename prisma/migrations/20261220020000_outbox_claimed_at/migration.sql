-- #107: when a worker took an event, until its result. With next_attempt_at it tells a running job from one that waits
-- for its retry, so a group can be limited across all workers.
ALTER TABLE "outbox_event" ADD COLUMN "claimed_at" TIMESTAMPTZ;
