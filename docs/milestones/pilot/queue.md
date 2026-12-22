# Pilot: queue

Slices that a helper can pick, in order. Each slice is one pull request and one issue with the label `pilot`. The stories are in [backend](backend.md), [frontend](frontend.md) and [integration](integration.md); what is on `main` is in [readiness](readiness.md). State on 2026-12-20: batch 12 is on `main`; batch 13 (#545: dashboard D1 to D12 through #521, the release gate job #516, AI agent tables #534, stale handoffs #540) is in CI.

Rules for every slice:

1. Take the first free slice of your list. Write your name on the issue, and mark it here in the pull request that changes the code.
2. A slice that touches a flow of the release gate adds or keeps a test tagged `@release-gate`. The flows are sign-in and session, Get started, dashboard, Locations, new order and invoice. The tests pass on a production build before each release ([#462](https://github.com/bombela1608/prorab-ai-agent/issues/462)).
3. Money, AWS access, deleting production data and emails to real people are for the owner. A slice names them under "Waits for the owner".
4. Each helper keeps at least 2 free slices in the list. If fewer are left, tell the product manager.

## Demo version first

The owner asked on 2026-12-21 for a demo version before the other work: a visitor of our website opens it with one click and sees what the product does. These slices come before every other free slice below. Pull requests already in flight are finished first.

**The first demo version contains:** the demo company "Bright Home Services" with the data of the stories on `main`; `/demo` with "Look as the owner" and "Look as the specialist"; the banner; all staff pages read-only; the database role `app_demo`; a new copy every night and at each release. It goes online when the owner sets `DEMO_ENABLED=true` in production.

**It leaves out, for later:** the tour (F11) and "Show me around"; answers of AI with sources (B3), card payments, refund and dispute (B5), shifts and travel (B6) in the demo data; checks on staging, 100 visitors at once, and 7 days online (I6 Done when 3 and 4). The nightly purge task in production came with #598.

| Order | Issue | Slice | Starts | Owns |
|---|---|---|---|---|
| 1 | #581 | B11.1 Database base: `is_demo`, role `app_demo` | Now | `prisma/*`, `src/platform/tenancy/*`, `src/modules/company/lists.ts`, `scripts/check-migrations.ts` |
| 2 | #582 | B11.2 Demo company script and `demo:build` | Now, on the branch of B11.1; merges after it | `src/modules/demo/*`, `scripts/demo-build.ts`, choice of adapters |
| 3 | #585 | F10.1 Start page and the mock demo session | Now | `src/app/demo/*`, `src/app/auth/demo/route.ts`, `src/mocks/auth.ts`, `src/mocks/fixtures.ts`, sign-in link |
| 4 | #586 | F10.2 Banner and read-only staff pages | Now; the page walk merges after F10.1 | `src/ui/*` (banner, shell, buttons, forms, board, calendar), `src/mocks/api.ts` |
| 5 | #583 | B11.3 Demo sessions and refusal of every change | After B11.1 | `src/modules/identity/demo.ts`, `src/platform/auth/*`, `src/platform/graphql/*`, config, rate limits |
| 6 | #584 | B11.4 Nightly copy, switch and purge | After B11.2 | `src/modules/demo/copies.ts`, `purge.ts`, `src/worker.ts`, `scripts/release-task.ts`, `docs/operations.md` |
| 7 | #588 | I6.1 Demo e2e on a production build | After B11.3, B11.4, F10.1, F10.2 | `e2e/demo.spec.ts` |
| 8 | #589 | I6.2 Demo online and the link on the website | After I6.1 is released and the owner switches the demo on | `bombela1608/prorab-site` |
| Optional | #587 | F11.1 Tour component, not in the first version | Now, for a free developer | `src/ui/tour.*` |

**In parallel from the start, 4 developers:** B11.1, B11.2, F10.1 and F10.2. The developer of B11.1 goes on with B11.3, the developer of B11.2 with B11.4. The developers of F10.1 and F10.2 take I6.1 and F11.1.

Each slice adds its texts only under its own key in `src/messages/en.json` (`demo.start`, `demo.banner`, `tour`). A conflict there is solved by a rebase. `package.json` gets one line from B11.2 and one from B11.4.

**Waits for the owner:** `DEMO_ENABLED=true` in production (AWS setting, a public login without password); the nightly task of `npm run demo:purge` with the purge login, which deletes old demo copies in the production database; staging for I6 Done when 2 to 4.

## Priority 1: the first screen of the company

Done or in batch 13: #433 numbers, #434 Needs attention, D1 to D12 (#485 to #496, except D11 #495, which waits in PR #513). The second and third waves follow the pattern of the first: a slot in `SLOT` and the component `DashboardBlock`.

| Order | Issue | Slice | Who | State |
|---|---|---|---|---|
| 1 | #523 | F7.D13 Slots and order of the second wave | Серёжа | PR #536 |
| 2 | #529 | F7.D19 Getting started checklist | Дима | PR #538 |
| 3 | #524 | F7.D14 Today by crew | Дима | PR #543 |
| 4 | #525 | F7.D15 Quotes waiting for the customer | Роман | PR #539 |
| 5 | #527 | F7.D17 Cash expected this week | Серёжа | PR #537 |
| 6 | #526 | F7.D16 Conversion: lead to quote to won | Серёжа | PR #542 |
| 7 | #528 | F7.D18 Overdue follow-ups | Дима | Free |
| 8 | #531 | F7.D21 Second wave: phone pass and gate test | Саша | PR open |
| 9 | #550 | F7.D25 Period and location choice | Серёжа | Free |
| 10 | #547 | F7.D22 Team today | Саша | Done |
| 11 | #548 | F7.D23 New and top customers | Саша | PR open |
| 12 | #549 | F7.D24 Orders by status | Дима | Free |
| 13 | #551 | F7.D26 Live blocks and time of the last update | Серёжа | Free |
| 14 | #552 | F7.D27 Third wave: phone pass and gate test | Дима | Last |
| 15 | #530 | F7.D20 AI assistant activity | none | Waits for B3.3 (#439) |

## Дима

In flight: D19 #529 (PR #538), D14 #524 (PR #543), I4a #462 (PR #516).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #528 | F7.D18 Overdue follow-ups | Free |
| 2 | #549 | F7.D24 Orders by status | Free |
| 3 | #531 | F7.D21 Second wave: phone pass and gate test | Free, after D14, D18, D19 |
| 4 | #552 | F7.D27 Third wave: phone pass and gate test | Free, last |
| 5 | #406 | F3.2 Assistant form | Free |
| 6 | #452 | F8.1 Shifts week | Free |

Next 3: #528, #549, #531.

## Игорь

In flight: B4.5 signed links #416 (PR #520), B4.6 part 1 #417 (PR #541), D11 #495 (PR #513, draft).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #418 | B4.7 PDF, emails and branding (branding table is in PR #544) | Free, after #544 |
| 2 | #444 | B6.1 Shifts and skills tables | Free |
| 3 | #445 | B6.2 Free times with shifts and skills | Free, after B6.1 |
| 4 | #437 | B3.1 LanguageModel, fake and settings | Саша PR open |
| 5 | #439 | B3.3 Run loop and read tools | Free, after B3.2 (PR #534) |

Next 3: #418, #444, #445.

## Роман

In flight: D15 #525 (PR #539), branding #423 (PR #544), then B4.6 part 2 portal #417.

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #547 | F7.D22 Team today | Free |
| 2 | #548 | F7.D23 New and top customers | Free |
| 3 | #424 | F4.5 Portal page /q/[token] | Free, after B4.6 part 2 |
| 4 | #425 | F4.6 Ends of a quote and the way on | Free, after F4.5 |

Next 3: #547, #548, #424.

## Серёжа

In flight: D13 #523 (PR #536), D17 #527 (PR #537), D16 #526 (PR #542), B9.4 #429 (PR #546).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #430 | B9.5 Customer merge | Free |
| 2 | #435 | F7.5 Merge screen and consents | Free, after B9.5 |
| 3 | #436 | F7.6 Channels and reminders settings | Free |
| 4 | #550 | F7.D25 Period and location choice | Free |
| 5 | #551 | F7.D26 Live blocks and time of the last update | Free |

Next 3: #430, #435, #436.

## Free for anyone, by priority of the story

| Issue | Slice | State |
|---|---|---|
| #408 | F3.4 Readiness list before AI is switched on | Free |
| #409 | F3.5 Try a question | Free |
| #410 | F3.6 Test chat | Free |
| #411 | F3.7 Results | Free |
| #440 | B3.4 Checks of an answer | Free, after B3.3 |
| #441 | B3.5 Handover, fallback and cost limit | Free, after B3.3 |
| #442 | B3.6 Booking | Free, after B3.5 and B6.2 |
| #443 | B3.7 The 50 conversations and ai:check | Free |
| #446 | B6.3 Geocoder | Free |
| #447 | B6.4 Travel time | Free, after B6.3 |
| #448 | B6.5 Service areas | Free, after B6.2 |
| #450 | B6.6 Hold and rework of orders | Free |
| #451 | B6.7 Late cancelling rule | Free |
| #453 | F8.2 Skills and place of a service | Free |
| #454 | F8.3 Postal codes of a location | Free |
| #455 | F8.4 Calendar marks and keyboard moves | Free, after B6.4 |
| #456 | F8.5 Choosing a time and refused moves | Free, after B6.4 |
| #457 | F8.6 Hold, rework and cancelling in the office | Free, after B6.6 |
| #458 | I1 Chat e2e against fakes | Free, after B3.6 |
| #459 | I2 Quote to payment e2e against fakes | Free, after B5 and F5 |
| #460 | I3 Customer side e2e against fakes | Free, after B7 and B8 |
| #461 | I4 Safe changes: scripts, tests, docs | Free |
| #463 | I5 First companies: scripts and docs | Серёжа, this pull request |
| #464 | I6 Demo online e2e | Free, after B11, F10, F11 |

Not split yet: B5 (#387), B7 (#389), B8 (#391), B10 leftovers (#392), F5 (#388), F6 (#390), and the tours of F11 (#395). B11, F10 and I6 are split under "Demo version first". The product manager splits them when a story before them is done.
