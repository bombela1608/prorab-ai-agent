# Pilot: queue

Slices that a helper can pick, in order. Each slice is one pull request and one issue with the label `pilot`. The stories are in [backend](backend.md), [frontend](frontend.md) and [integration](integration.md); what is on `main` is in [readiness](readiness.md). State on 2026-12-22, checked on GitHub: batch 17 (#574) and the demo pull requests #591 to #597 are on `main`; #598 and #600 to #608 are open.

Rules for every slice:

1. Take the first free slice of your list. Write your name on the issue, and mark it here in the pull request that changes the code.
2. A slice that touches a flow of the release gate adds or keeps a test tagged `@release-gate`. The flows are sign-in and session, Get started, dashboard, Locations, new order and invoice. The tests pass on a production build before each release ([#462](https://github.com/bombela1608/prorab-ai-agent/issues/462)).
3. Money, AWS access, deleting production data and emails to real people are for the owner. A slice names them under "Waits for the owner".
4. Each helper keeps at least 2 free slices in the list. If fewer are left, tell the product manager.

## Demo version first

The owner asked on 2026-12-21 for a demo version before the other work: a visitor of our website opens it with one click and sees what the product does. These slices come before every other free slice below. Pull requests already in flight are finished first.

**The first demo version contains:** the demo company "Bright Home Services" with the data of the stories on `main`; `/demo` with "Look as the owner" and "Look as the specialist"; the banner; all staff pages read-only; the database role `app_demo`; a new copy every night and at each release. It goes online when the owner sets `DEMO_ENABLED=true` in production.

**It leaves out, for later:** the tour (F11) and "Show me around"; answers of AI with sources (B3), card payments, refund and dispute (B5), shifts and travel (B6) in the demo data; checks on staging, 100 visitors at once, and 7 days online (I6 Done when 3 and 4). The nightly purge task in production came with #598.

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #581 | B11.1 Database base: `is_demo`, role `app_demo` | Done, #592 |
| 2 | #582 | B11.2 Demo company script and `demo:build` | Done, #594 |
| 3 | #585 | F10.1 Start page and the mock demo session | Done, #591 |
| 4 | #586 | F10.2 Banner and read-only staff pages | Done, #597 |
| 5 | #583 | B11.3 Demo sessions and refusal of every change | Done, #595 |
| 6 | #584 | B11.4 Nightly copy, switch and purge | Done, #596 |
| 7 | #588 | I6.1 Demo e2e on a production build | PR #605 |
| 8 | #589 | I6.2 Demo online and the link on the website | After I6.1 is released and #598 is merged |
| 9 | #599 | B11 A demo company with a lot of data (owner, 2026-12-22) | PR #607 |
| 10 | #464 | B11 and I6: demo on in production and nightly purge (owner, 2026-12-22) | PR #598 |
| Optional | #587 | F11.1 Tour component, not in the first version | Done, #593 |

**In parallel from the start, 4 developers:** B11.1, B11.2, F10.1 and F10.2. The developer of B11.1 goes on with B11.3, the developer of B11.2 with B11.4. The developers of F10.1 and F10.2 take I6.1 and F11.1.

Each slice adds its texts only under its own key in `src/messages/en.json` (`demo.start`, `demo.banner`, `tour`). A conflict there is solved by a rebase. `package.json` gets one line from B11.2 and one from B11.4.

**Waits for the owner:** staging for I6 Done when 2 to 4. The owner said yes on 2026-12-22 to `DEMO_ENABLED=true` and the nightly `npm run demo:purge` in production; #598 builds both.

## Priority 1: the first screen of the company

D1 to D26 are on `main`.

| Issue | Slice | State |
|---|---|---|
| #525 | F7.D15 Quotes waiting for the customer | On `main` (#539, batch 17); the issue is still open |
| #552 | F7.D27 Third wave: phone pass and gate test | Free, last |
| #530 | F7.D20 AI assistant activity | Waits for B3.3 (#439) |
| #562 | D18 Follow up: follow-ups from the review of #554 | Free |

## In flight

Open pull requests, checked on GitHub on 2026-12-22.

| PR | Issue | Slice | Waits for |
|---|---|---|---|
| #598 | #464 | Demo on in production and nightly purge of old copies | Review |
| #600 | #406 | F3.2 Assistant form (Роман) | Review |
| #601 | #444 | B6.1 Shifts, skills and the skills a service needs (Игорь) | Review |
| #602 | #450 | B6.6 Hold, release and rework of orders | Review |
| #603 | #446 | B6.3 Geocoder interface and adapters, part 1 | Review |
| #604 | none | Fix of the flaky bell test in `e2e/notifications.spec.ts` | Review |
| #605 | #588 | I6.1 Demo e2e on a production build | Review |
| #606 | #450 | F8 mock of hold, release and rework | #602 |
| #607 | #599 | B11 a year of work in the demo company | Review |
| #608 | #452 | F8.1 Shifts page | Review |
| #573 | #424 | F4.5 Portal page /q/[token], draft (Роман) | Draft, not ready |

## Built on branches, without a pull request

Each opens its pull request against `main` when the branch below it is merged.

| Branch | Issue | Slice | Built on |
|---|---|---|---|
| `pilot-b6-2-free-times` | #445 | B6.2 Free times with shifts and skills | #601 |
| `pilot-b6-3b-geocoder-worker` | #446 | B6.3 part 2: positions of addresses in the worker | #603 |
| `pilot-b6-4-travel` | #447 | B6.4 Travel time, and the conflicts of visits of one employee on one day | #445 and the geocoder branches |
| `pilot-b6-5-service-areas` | #448 | B6.5 Service areas and postal codes | #445 |
| `pilot-b6-7-late-cancel` | #451 | B6.7 Late cancelling rule | #602 |

## On `main`, with the issue still open

These issues can be closed, or keep only their follow-ups: #416 B4.5 signed links (#520, batch 16), #417 B4.6 acceptance and the portal endpoint (#541, #564), #525 F7.D15 (#539). #430 B9.5 is closed and on `main` (#555). For #435 F7.5, the merge screen is on `main` (#559); the consents wait for B8.

## Free, by priority of the story

| Issue | Slice | State |
|---|---|---|
| #435 | F7.5 Merge screen and consents, the rest of it (Серёжа) | Free; consents wait for B8 |
| #439 | B3.3 Run loop and read tools | Free |
| #408 | F3.4 Readiness list before AI is switched on | Free |
| #409 | F3.5 Try a question | Free |
| #410 | F3.6 Test chat | Free |
| #411 | F3.7 Results | Free |
| #440 | B3.4 Checks of an answer | Free, after B3.3 |
| #441 | B3.5 Handover, fallback and cost limit | Free, after B3.3 |
| #442 | B3.6 Booking | Free, after B3.5 and B6.2 |
| #443 | B3.7 The 50 conversations and ai:check | Free |
| #425 | F4.6 Ends of a quote and the way on | Free, after F4.5 |
| #567 | Portal endpoint: follow-ups from the security review of #564 | Free |
| #453 | F8.2 Skills and place of a service | Free, after B6.1 |
| #454 | F8.3 Postal codes of a location | Free, after B6.5 |
| #455 | F8.4 Calendar marks and keyboard moves | Free, after B6.4 |
| #456 | F8.5 Choosing a time and refused moves | Free, after B6.4 |
| #457 | F8.6 Hold, rework and cancelling in the office | Free, after B6.6 |
| #458 | I1 Chat e2e against fakes | Free, after B3.6 |
| #459 | I2 Quote to payment e2e against fakes | Free, after B5 and F5 |
| #460 | I3 Customer side e2e against fakes | Free, after B7 and B8 |
| #461 | I4 Safe changes: scripts, tests, docs | Free |
| #463 | I5 First companies: scripts and docs | Free |

Not split yet: B5 (#387), B7 (#389), B8 (#391), B10 leftovers (#392), F5 (#388), F6 (#390), and the tours of F11 (#395). The product manager splits them when a story before them is done.
