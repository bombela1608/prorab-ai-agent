# Pilot: queue

Slices that a helper can pick, in order. Each slice is one pull request and one issue with the label `pilot`. The stories are in [backend](backend.md), [frontend](frontend.md) and [integration](integration.md); what is on `main` is in [readiness](readiness.md). State on 2026-12-23, checked on GitHub at 12:00 UTC: the demo is online in production (#598), with the fixes of its build and release (#631, #637, #641, #648, #709), the full demo data (#607, #677) and the tours (#668, #692); B3.3 (#614), B5 part 1 (#646) and the merged-customer address (#702) are on `main` too. The pull requests still open are listed under "In flight".

**Development stopped 2026-12-23 (owner):** in-flight work finishes, nothing new starts. The pull requests under "In flight" are finished and released; the slices under "Free" and the stories not split yet are not started.

**Owner decisions of 2026-12-23:**

- #644 (the nightly demo build in the release task on Fargate) is not done: no new cost. The nightly copy stays as it is on `main`.
- The switch "Messages to customers" (#675) silences receipts only. Emails with invoices always go out.
- "Require review from Code Owners" stays off in the branch protection.

## On hold and closed at the end of development

Development closed on 2026-12-23 by the owner's order. Nothing below is started again without the owner.

| Item | State | Reason |
|---|---|---|
| #745 AI agents in the app menu (epic), with #744, #738, #739, #740, #741, #742 and #410 (test chat) | On hold | Owner's decision: new tasks, not work in flight |
| #743 Connect the real AI models | On hold | No paid AI for now (owner) |
| #644 Nightly demo build in the release task on Fargate | Closed | No new cost (owner) |
| #672 Customer portal pages (F6) | Closed | New work, not finished in flight |
| `ecs:ListTasks` for the release role | Not done | Not needed for now (owner) |

Rules for every slice:

1. Take the first free slice of your list. Write your name on the issue, and mark it here in the pull request that changes the code.
2. A slice that touches a flow of the release gate adds or keeps a test tagged `@release-gate`. The flows are sign-in and session, Get started, dashboard, Locations, new order and invoice. The tests pass on a production build before each release ([#462](https://github.com/bombela1608/prorab-ai-agent/issues/462)).
3. Money, AWS access, deleting production data and emails to real people are for the owner. A slice names them under "Waits for the owner".
4. Each helper keeps at least 2 free slices in the list. If fewer are left, tell the product manager.

## Demo version first

The owner asked on 2026-12-21 for a demo version before the other work: a visitor of our website opens it with one click and sees what the product does. The demo is online in production at `/demo` since #598 (2026-12-22).

| Order | Issue | Slice | State |
|---|---|---|---|
| 1 | #581 | B11.1 Database base: `is_demo`, role `app_demo` | Done, #592 |
| 2 | #582 | B11.2 Demo company script and `demo:build` | Done, #594 |
| 3 | #585 | F10.1 Start page and the mock demo session | Done, #591 |
| 4 | #586 | F10.2 Banner and read-only staff pages | Done, #597, card look #678 |
| 5 | #583 | B11.3 Demo sessions and refusal of every change | Done, #595 |
| 6 | #584 | B11.4 Nightly copy, switch and purge | Done, #596; the build runs in the release and the worker without waiting (#631, #641, #709) |
| 7 | #588 | I6.1 Demo e2e on a production build | Done, #605 |
| 8 | #589 | I6.2 Demo online and the link on the website | Demo online (#598); the link on `prorabagent.com` is in `bombela1608/prorab-site` |
| 9 | #599 | B11 A demo company with a lot of data (owner, 2026-12-22) | Done, #607 and #677 |
| 10 | #464 | B11 and I6: demo on in production and nightly purge (owner, 2026-12-22) | On `main` (#598); open: staging for I6 Done when 2 to 4 |
| 11 | #395 | F11 Tours of the demo | On `main` (#668, #679, #692); the issue is still open |
| Optional | #587 | F11.1 Tour component | Done, #593 |

Open demo pull requests: #694 (no changes of a quote in the demo), #710 (one build at a time and a release check of the copy), #716 (name the tour step a test did not reach), #732 (one demo build in CI), #736 (a test of the nightly claim), #658 (build the copy before the release gate: likely not needed since #641; close unless its author says otherwise).

**Waits for the owner:** staging for I6 Done when 2 to 4. #644, which moved the nightly demo build into the release task on Fargate, is not done (owner, 2026-12-23).

## Priority 1: the first screen of the company

D1 to D26 are on `main`. D12 (#496) is done: its work, #514, came to `main` with batch 13 (#521, #545).

| Issue | Slice | State |
|---|---|---|
| #552 | F7.D27 Third wave: phone pass and gate test | PR #623 |
| #530 | F7.D20 AI assistant activity | PR #704 (B3.3 is on `main`, #614) |
| #433 | Numbers open their list with the same period and location | PR #653 |
| #562 | D18 Follow up: follow-ups from the review of #554 | Free |

## In flight

Open pull requests by story, checked on GitHub on 2026-12-23 at 12:00 UTC. Draft pull requests are marked.

| Story | Pull requests |
|---|---|
| F7 first screen | #616 revenue of the chosen days opens their payments, and the mock dashboard narrows to a location |
| B3 AI answers | #685 B3.4 checks (#440), #686 B3.5 handover and cost limit (#441), #687 B3.6 booking (#442), #683 B3.7 the 50 conversations (#443), #703 clock and redelivered answers, #726 cost holds with the real clock |
| F3 AI settings | #600 F3.2 assistant form (#406), #611 test chat card (#410) |
| B4 and F4 quotes | #573 F4.5 portal page (#424), #615 F4.6 ends of a quote (#425), #618 F4.3 approval (#421), #619 portal review follow-ups (#567), #639 quote emails (#571), #713 tabs and a sent quote in the demo |
| B5 and F5 payments | #645 refund dialogs (#388), #649 totals with refunds (#647), #651 credit on open invoices (#388), #652 credit note PDF, #656 receipts (draft), #659 deposit invoices (draft), #661 refunds on the pages (draft), #708 payment provider hooks, #719 money sequences (#387), #729 and #731 refund notices |
| B6 and F8 scheduling | #601 B6.1 (#444), #695 B6.2 (#445), #603 and #696 B6.3 (#446), #697 B6.4 (#447), #698 B6.5 (#448), #602 B6.6 (#450), #699 B6.7 (#451), #700 visits that no longer fit, #712 travel in free times (#707), #606 hold mock (#450), #608 F8.1 shifts page (#452), #612 F8.2 skills (#453), #626 F8.3 postal codes (#454), #727 calendar keyboard moves (#723), #613 F8.6 hold in the office (#457) |
| B7, B8 and F6 customers | #662 B7 part 1, #671 portal sign-in gate test, #667 B8 part 1, #672 F6 portal pages (draft), #675 customer message switches |
| B9 and F7 customers | #610 F7.5 merge dialog (#435), #638 records of a merged customer (#557) |
| B10 tasks and search | #670 unreadable documents, #718 quotes in the search (#392), #721 customer not reached |
| I tests and operations | #629 I4 release targets (#461), #620 I5 pilot companies (#463), #693 I2 quote to payment (#459), #689 I3 portal (#460), #701 I1 chat booking (#458), #634 open handoffs (#535), #636 SES bounces, #640 history rows (#622), #720 drag warm-up, #730 tests after New Year 2027 |
| Design | #705 quiet Remove, #722 and #725 48 px targets |

## Free, by priority of the story

Not started. Stopped on 2026-12-23 with the rest of new development.

| Issue | Slice | State |
|---|---|---|
| #562 | D18 follow-ups from the review of #554 | Free |
| #408 | F3.4 Readiness list before AI is switched on | Free |
| #411 | F3.7 Results | Free |
| #455 | F8.4 Calendar marks and keyboard moves | Free, after B6.4 (#697) |
| #456 | F8.5 Choosing a time and refused moves | Free, after B6.4 (#697) |

Not split yet: B5 (#387) beyond the pull requests above, B7 (#389), B8 (#391), B10 leftovers (#392), F5 (#388) and F6 (#390). The product manager splits them when a story before them is done.
