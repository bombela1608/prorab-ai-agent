-- When the worker emailed a quote to its customer, and when it emailed the accepted quote back (#571). The bus delivers
-- an event at least once, so the handlers check these before they send again.
ALTER TABLE "quote" ADD COLUMN "emailed_at" TIMESTAMPTZ,
ADD COLUMN "accepted_emailed_at" TIMESTAMPTZ;
