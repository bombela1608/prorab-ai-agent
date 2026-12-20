# Pilot: queue

Slices that a helper can pick, in order. Each slice is one pull request and one issue with the label `pilot`. The stories are in [backend](backend.md), [frontend](frontend.md) and [integration](integration.md); what is on `main` is in [readiness](readiness.md). State on 2026-12-20, batch 11 online.

Rules for every slice:

1. Take the first free slice of your list. Write your name on the issue, and mark it here in the same pull request that changes the code.
2. A slice that touches a flow of the release gate adds or keeps a test tagged `@release-gate`. The flows are sign-in and session, Get started, dashboard, Locations, new order and invoice. The tests pass on a production build before each release ([#462](https://github.com/bombela1608/prorab-ai-agent/issues/462)).
3. Money, AWS access, deleting production data and emails to real people are for the owner. A slice names them under "Waits for the owner".
4. Each helper keeps at least 2 free slices in the list. If fewer are left, tell the product manager.

## Priority 1: the first screen of the company

Done on `main`: #433 numbers, #434 Needs attention. In pull requests and being combined into one branch (#521): D1 to D12 (#485 to #496). The second wave follows the pattern of the first: a slot in `SLOT` and the component `DashboardBlock`.

| Order | Issue | Slice | Who |
|---|---|---|---|
| 1 | #523 | F7.D13 Slots and order of the second wave | Серёжа |
| 2 | #529 | F7.D19 Getting started checklist | Дима |
| 3 | #524 | F7.D14 Today by crew | Дима |
| 4 | #525 | F7.D15 Quotes waiting for the customer | Роман |
| 5 | #527 | F7.D17 Cash expected this week | Серёжа |
| 6 | #526 | F7.D16 Conversion: lead to quote to won | Серёжа |
| 7 | #528 | F7.D18 Overdue follow-ups | Дима |
| 8 | #531 | F7.D21 Second wave: phone pass and gate test | Дима |
| 9 | #530 | F7.D20 AI assistant activity | Waits for B3 (#439) |

## Дима

In flight: #505 D1 layout (PR #505), #507 D4 My tasks (PR #507), #512 D7 waiting (PR #512), #514 D12 gate and phone (PR #514), #462 I4a release gate (PR #516).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #524 | F7.D14 Today by crew | Free |
| 2 | #528 | F7.D18 Overdue follow-ups | Free |
| 3 | #529 | F7.D19 Getting started checklist | Free |
| 4 | #531 | F7.D21 Second wave: phone pass and gate test | Free, after D14, D18, D19 |
| 5 | #406 | F3.2 Assistant form | Free |
| 6 | #452 | F8.1 Shifts week | Free |

Next 3: #524, #528, #529.

## Игорь

In flight: #415 B4.4 limits (PR #508), #416 B4.5 signed links (PR #520), #495 D11 To approve (PR #513, draft).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #417 | B4.6 Portal endpoint and acceptance | Free, after #520 merges |
| 2 | #418 | B4.7 PDF, emails and branding | Free |
| 3 | #444 | B6.1 Shifts and skills tables | Free |
| 4 | #445 | B6.2 Free times with shifts and skills | Free, after B6.1 |
| 5 | #437 | B3.1 LanguageModel, fake and settings | Free |

Next 3: #417, #418, #444.

## Роман

In flight: #419 F4.1 list (PR #477), #420 F4.2 editor (PR #479), #421 F4.3 send flow (part 1, PR #501), #492 D8 unpaid (PR #506), #493 D9 payments (PR #511), #494 D10 activity (PR #517).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #423 | F4.4 Brand settings | Free |
| 2 | #424 | F4.5 Portal page /q/[token] | Free, after B4.6 |
| 3 | #425 | F4.6 Ends of a quote and the way on | Free, after F4.5 |
| 4 | #525 | F7.D15 Quotes waiting for the customer | Free |

Next 3: #423, #424, #425.

## Серёжа

In flight: #521 dashboard-all (PR #521, combines D2 to D6, D8 to D10), #431 F7.1 (PR #480), #432 F7.2 (PR #484).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #523 | F7.D13 Slots and order of the second wave | Free, first |
| 2 | #526 | F7.D16 Conversion funnel | Free |
| 3 | #527 | F7.D17 Cash expected this week | Free |
| 4 | #429 | B9.4 Read the file outside the database process | Free |
| 5 | #430 | B9.5 Customer merge | Free |
| 6 | #435 | F7.5 Merge screen and consents | Free, after B9.5 |
| 7 | #436 | F7.6 Channels and reminders settings | Free |

Next 3: #523, #526, #527.

## Free for anyone, by priority of the story

| Issue | Slice | State |
|---|---|---|
| #407 | F3.3 Website settings | In PR #519 |
| #408 | F3.4 Readiness list before AI is switched on | Free |
| #409 | F3.5 Try a question | Free |
| #410 | F3.6 Test chat | Free |
| #411 | F3.7 Results | Free |
| #438 | B3.2 Tables and agent | Free, after B3.1 |
| #439 | B3.3 Run loop and read tools | Free, after B3.2 |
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
| #463 | I5 First companies: scripts and docs | Free |
| #464 | I6 Demo online e2e | Free, after B11, F10, F11 |
| #530 | F7.D20 AI assistant activity | Waits for B3.3 |

Not split yet: B5 (#387), B7 (#389), B8 (#391), B10 leftovers (#392), B11 (#394), F5 (#388), F6 (#390), F10 (#393), F11 (#395). The product manager splits them when a story before them is done.
