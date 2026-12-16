# v1.0: Integration

The path of a stranger: from the website to a paying company, and out again.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

**Needed from the owner**

| Item | Needed for | Note |
|---|---|---|
| Answers to the [open questions](../../OPEN_QUESTIONS.md) about plans, prices and tax | B1, F1 | Before step 1 |
| Own Stripe account for plans, separate from the platform account | B1 | Stripe checks our company again |
| Intuit developer account and review of our app | B3 | Start at step 1. Intuit decides, and the time is not certain |
| Slack app with approved rights | B3 | Public listing is not needed |
| Google sign-in with our name and logo | B5 | Google checks the domain and the privacy policy |
| Two people as operators, each with a passkey | B7 | Emergency access needs both |
| 250 checked conversations of the pilot | B8 | With written agreement of the companies |
| Company for the outside security check | I4 | Ask at step 2. It needs a date and costs money |
| Final terms, privacy policy and data agreement | I5 | Text with legal meaning |
| Person who answers alarms, and one who replaces them | I4 | Day and night |

## V1-I1 From visitor to paying company

As an owner, I go from the website to a paid plan without talking to anyone.

**Status:** Not started · **Needs:** F1, F5, F6, B1, B5

**Build:** real operations of these stories; `e2e/buy.spec.ts`, `e2e/read-only.spec.ts`

**Behaviour**
- Website, sign-up, trial, setup, first booking, plan, payment, bill.
- The owner sets up the second factor on this path, once and without losing the form.
- Payment accepted, refused, expired and repaired each show the right state.
- Read-only mode is the same on the screen, in the API, in the chat and for automation. I2 adds the API and automation.

**Decided**
- Stripe runs with its test clocks, our side with `TEST_CLOCK`. Both are moved together by one helper.

**Done when**
1. `e2e/buy.spec.ts` covers the path with simulated time: day 1, 7, 13, 14 and 28, a purchase on day 5, a failed renewal, its repair on day 13 after it, and its end.
2. `e2e/read-only.spec.ts` opens pages, portal, chat and links of one company before, during and after read-only.
3. The path also works with Google sign-in, and on a phone.
4. The path was walked once with a real card, and the bill is right.

## V1-I2 Automation and integrations from end to end

As an owner, I finish a job, and the invoice appears in QuickBooks and the message in Slack.

**Status:** Not started · **Needs:** F2, F3, F4, F7, F8, F9, B2, B3, B4, B8, B9, B10

**Build:** real operations of these stories; `e2e/automation.spec.ts`, `e2e/accounting.spec.ts`, `e2e/api.spec.ts`, `e2e/chat-visits.spec.ts`

**Behaviour**
- A change on the screen starts the workflow, and its result appears on the screen without reloading.
- With QuickBooks switched off for a day, everything arrives afterwards, once.
- The API, the screen and a workflow get the same answer for the same action.
- A visit that the customer moves in the chat appears in the calendar, starts its workflow, and is told once.
- Own stages, fields and price lists work in workflows, in the API and in reports.

**Decided**
- The tests of every pull request use the fakes. The test companies of QuickBooks and Slack are used on staging, before each release.

**Done when**
1. `e2e/automation.spec.ts` covers the path with test accounts of QuickBooks and Slack on staging.
2. `e2e/accounting.spec.ts` covers: deposit, final invoice, two payments, credit note, void, taken back, and each reason for waiting.
3. A lead made with the API starts a workflow, is in the report of sources, and its webhook arrives, all within 10 seconds.
4. One bookkeeper compares a month of a pilot company in QuickBooks with our reports and finds no difference that is not in the list to enter by hand.
5. `e2e/chat-visits.spec.ts` covers: code for a known and an unknown contact, moving, cancelling under each of the three rules, an expired code, and a suggested reply. The 300 conversations pass against the real server.

## V1-I3 Leaving

As an owner, I export, close and change my mind.

**Status:** Not started · **Needs:** F5, F10, B5, B6, B7, I2

**Build:** real operations of these stories; `e2e/leaving.spec.ts`, `e2e/support.spec.ts`

**Behaviour**
- The export contains every record that the screens show.
- After closing, the team and customers lose access at once. Within 30 days everything comes back.
- After deletion, a search for the company in every store finds nothing except the bills and the entries that V1-B6 names.
- Support sees a company only between the approval and its end.

**Done when**
1. `e2e/leaving.spec.ts` covers the path with a full example company and simulated time: closing, undo on day 29, closing again, deletion on day 30.
2. The same company has connections to QuickBooks, Slack, Stripe and Twilio in their test modes. After the deletion each refuses our old keys.
3. A backup from day 29 is restored on staging after the deletion, as in `docs/operations.md`. The company is not there.
4. `e2e/support.spec.ts` covers: request, approval, reading, end by the owner, refused emergency, emergency with two operators.

## V1-I4 Ready for strangers

As a developer, I know how the system behaves when things go wrong.

**Status:** Not started · **Needs:** I1, I2, I3

**Read first:** [hosting](../../tech-stack.md#hosting), [online](../../architecture.md#online), [multi-tenancy tests](../../multi-tenancy.md#tests)

**Build**
- `infra/`: two copies of application, worker and embeddings in two zones, the standby database, CloudFront and WAF, and the scan of files.
- The interface `FileScanner` with the adapters `guardduty` and `simulated`, a fake and contract tests; column `scan_ref` in [`file_object`](../../data-model/15-shared-infrastructure.md#file_object).
- Limits for each company in the application and the worker.
- `tests/load`: the load test as a command.

**Behaviour**
- It keeps working when one data center fails. Requests may fail for at most 2 minutes, and nothing that was confirmed is lost.
- One very busy company does not slow the others: tested with 100 companies, one 20 times as busy.
- A company can use at most half of the places in each group of the worker while others wait, and has at most 20 requests at the same time. Above that the answer is `429`.
- A database query of the application ends after 5 seconds. Export, deletion and import have their own limit.
- Uploads are checked for malware. A file can be opened, read by AI or sent only after the check. A refused file is deleted, and the person is told.
- Attacks on the site are limited before they reach it.
- An outside security check has no open serious finding.
- Each alarm has been triggered once on purpose, and someone answers it.

| Case, added to the [alarms of the pilot](../pilot/integration.md#pilot-i4-safe-changes) | Limit |
|---|---|
| Message of Stripe Billing not handled | 10 minutes |
| Difference in the nightly comparison of plans | Any |
| Connections that lost their access | More than 20% of one provider in an hour |
| Deletion or export of a company failed | Any |
| Emergency access | Any |
| Second factor failed | More than 100 in 10 minutes |
| Backup older than | 26 hours |

**Decided**
- Goal: 95% of requests are answered within 500 ms with 100 busy companies.
- "Busy" is a company with 10 people who each send a request every 5 seconds, and 20 conversations an hour.
- With CloudFront in front, the IP of a person comes from the header that CloudFront sets. The load balancer accepts only CloudFront, so nobody can set this header. Without this change, all limits by IP would count everyone as one person.
- Streams of events go through CloudFront without a cache. Pages of staff and portal are never cached there.
- The database can be restored to any minute of the last 30 days. At most 5 minutes of data may be lost, and the restore takes at most 4 hours.
- The old files are scanned once before the launch.

**Not here:** Second region, a promise of uptime with money back, certificates such as SOC 2.

**Done when**
1. The results of each check are in `docs/operations.md`, with date and numbers.
2. One zone is switched off during the load test, and the limits above are kept.
3. A test file for virus scanners is refused in every upload: photo, document for AI, import, logo.
4. A request to the load balancer past CloudFront is refused.
5. A restore to a chosen minute was done by a person who did not write the instructions.
6. The load test runs with one command and is repeated before each release that changes queries on every page.

## V1-I5 Launch

As the team, we open sign-up and watch.

**Status:** Not started · **Needs:** I4

**Build**
- The public website with plans, prices, terms, privacy policy and data agreement.
- `docs/launch.md`: the list for the day, who watches, and what closes the sign-up again.
- `npm run launch:report`: sign-ups, steps of the setup, plans, failures and questions to support for a period.

**Behaviour**
- Prices, terms, privacy policy and data agreement are final and online. Everyone who has a login accepts them with the next sign-in.
- The website claims only what works. No certificate is named before we have it. Features that come after v1.0 are named as planned or not at all.
- Sign-up can be paused with one switch. The website then says so.
- The companies of the pilot know 30 days before what changes for them, and what it will cost.

**Decided**
- Sign-up is closed again at once after a leak between companies, a double charge, or two hours without service.
- A question to support is answered within one working day.

**Done when** ten companies pay and set up without our help. "Without help" means without a call and without support access before the first payment.
