# Pilot: queue

Slices that a helper can pick, in order. Each slice is one pull request and one issue with the label `pilot`. The stories are in [backend](backend.md), [frontend](frontend.md) and [integration](integration.md); what is on `main` is in [readiness](readiness.md).

Rules for every slice:

1. Take the next free slice of your list. Write your name on the issue.
2. A slice that touches a flow of the release gate adds or keeps a test tagged `@release-gate`. The flows are sign-in and session, Get started, dashboard, Locations, new order and invoice. The tests pass on a production build before each release ([#462](https://github.com/bombela1608/prorab-ai-agent/issues/462)).
3. Money, AWS access, deleting production data and emails to real people are for the owner. A slice names them under "Waits for the owner".

The dashboard numbers come first: the owner expects them, and the dashboard shows only today's visits. Next comes the release gate, then the other slices.

## Дима: dashboard first

| Order | Issue | Slice | Who | Next |
|---|---|---|---|---|
| 1 | #433 | F7.3 Dashboard numbers | Дима | Next 1 |
| 2 | #434 | F7.4 Needs attention list | Дима | Next 2 |
| 3 | #462 | I4a Release gate: main flows on a production build before each release | Дима | Next 3 |

## Игорь: PILOT-B4

| Order | Issue | Slice | Who | Next |
|---|---|---|---|---|
| 1 | #412 | B4.1 Quote tables, numbers and save | Игорь | Next 1 |
| 2 | #413 | B4.2 Send, freeze, withdraw and lead stages | Игорь | Next 2 |
| 3 | #414 | B4.3 Revisions | Игорь | Next 3 |
| 4 | #415 | B4.4 Limits and approval | Игорь |  |
| 5 | #416 | B4.5 Signed links | Игорь |  |
| 6 | #417 | B4.6 Portal endpoint and acceptance | Игорь |  |
| 7 | #418 | B4.7 PDF, emails and branding | Игорь |  |

## Роман: PILOT-F4

| Order | Issue | Slice | Who | Next |
|---|---|---|---|---|
| 1 | #419 | F4.1 Quote list with views | Роман | Next 1 |
| 2 | #420 | F4.2 Editor with live totals and autosave | Роман | Next 2 |
| 3 | #421 | F4.3 Send flow, statuses and revisions | Роман | Next 3 |
| 4 | #423 | F4.4 Brand settings | Роман |  |
| 5 | #424 | F4.5 Portal page /q/[token] | Роман |  |
| 6 | #425 | F4.6 Ends of a quote and the way on | Роман |  |

## Серёжа: PILOT-B9, then the rest of PILOT-F7, after the urgent bug

| Order | Issue | Slice | Who | Next |
|---|---|---|---|---|
| 1 | #426 | B9.1 Parser, mapping and row checks | Серёжа | Next 1 |
| 2 | #427 | B9.2 Import job and run | Серёжа | Next 2 |
| 3 | #428 | B9.3 CSV report | Серёжа | Next 3 |
| 4 | #429 | B9.4 Read the file outside the database process | Серёжа |  |
| 5 | #430 | B9.5 Customer merge | Серёжа |  |
| 6 | #431 | F7.1 Import: file, mapping, preview | Серёжа |  |
| 7 | #432 | F7.2 Import: run, progress, result and report | Серёжа |  |
| 8 | #435 | F7.5 Merge screen and consents on the customer page | Серёжа |  |
| 9 | #436 | F7.6 Channels and reminders settings | Серёжа |  |

## Ready, nobody has them yet (by priority of the story)

| Order | Issue | Slice | Who | Next |
|---|---|---|---|---|
| 1 | #405 | F3.1 Knowledge page: upload, status, withdraw (PR #214) | none | |
| 2 | #406 | F3.2 Assistant form: name, tone, hours, instructions, switch | none | |
| 3 | #407 | F3.3 Website settings: allowed sites, greeting, color, code | none | |
| 4 | #408 | F3.4 Readiness list before AI is switched on | none | |
| 5 | #409 | F3.5 Try a question: passages as customer or staff | none | |
| 6 | #410 | F3.6 Test chat with the unsaved form | none | |
| 7 | #411 | F3.7 Results: conversations of 7 days and solved alone | none | |
| 8 | #437 | B3.1 LanguageModel, fake and settings | none | |
| 9 | #438 | B3.2 Tables and agent | none | |
| 10 | #439 | B3.3 Run loop and read tools | none | |
| 11 | #440 | B3.4 Checks of an answer | none | |
| 12 | #441 | B3.5 Handover, fallback and cost limit | none | |
| 13 | #442 | B3.6 Booking: propose_booking, bookOnline, confirm | none | |
| 14 | #443 | B3.7 The 50 conversations and ai:check | none | |
| 15 | #444 | B6.1 Shifts and skills tables and operations | none | |
| 16 | #445 | B6.2 Free times with shifts and skills | none | |
| 17 | #446 | B6.3 Geocoder and position lookup | none | |
| 18 | #447 | B6.4 Travel time | none | |
| 19 | #448 | B6.5 Service areas and postal codes of locations | none | |
| 20 | #450 | B6.6 Hold and rework of orders | none | |
| 21 | #451 | B6.7 Late cancelling rule | none | |
| 22 | #452 | F8.1 Shifts week | none | |
| 23 | #453 | F8.2 Skills and place of a service | none | |
| 24 | #454 | F8.3 Postal codes of a location | none | |
| 25 | #455 | F8.4 Calendar marks and keyboard moves | none | |
| 26 | #456 | F8.5 Choosing a time and refused moves | none | |
| 27 | #457 | F8.6 Hold, rework and cancelling in the office | none | |
| 28 | #458 | I1 A visit through the chat (e2e against fakes now) | none | |
| 29 | #459 | I2 From quote to card payment (e2e against fakes now) | none | |
| 30 | #460 | I3 Customer side (e2e against fakes now) | none | |
| 31 | #461 | I4 Safe changes (scripts, tests and docs now) | none | |
| 32 | #463 | I5 First companies (script and docs now) | none | |
| 33 | #464 | I6 Demo online (e2e against fakes now) | none | |

The slices of B5, B7, B8, B10, B11, F5, F6, F9, F10 and F11 are not split yet. Their stories are issues #387 to #395 and #392.
