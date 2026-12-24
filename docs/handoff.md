# Handoff: MVP-I5 Going online

The state of [MVP-I5](milestones/mvp/integration.md#mvp-i5-going-online) on 2026-12-19, for the next session. How to operate the platform is in [operations](operations.md). This page only says what is done, what is left, and who can do it.


## End of development, 2026-12-23

The owner closed development on 2026-12-23: the work in flight was finished, merged and released, and nothing new was started. Each story's **Status** in the [milestones](milestones/README.md) says what it has on `main`.

### Live

- The application at `https://app.prorabagent.com`, released from `main` by the workflow `Release` with the owner's approval. The MVP path from a request to a paid invoice, with the release gate on a production build before each release (#516).
- The public demo at `/demo`, with a new copy every night, the tours of the office and the phone, and the link "Try the demo" on `prorabagent.com` (#598, #607, #668, #677).
- The pilot parts merged by the close, each against its fake where an outside service is needed: the website chat and the inbox, knowledge, the AI assistant settings and its run with checks, handover, fallback and the daily cost limit (B3.1 to B3.5), quotes with PDF, emails, approval and acceptance by phone, refunds, credit notes, receipts, deposits, disputes and write-off with the fake payment provider, customer import and merge, the dashboard, tasks, notifications and search, the first part of customer sign-in and of messages by email and SMS, and the parts of scheduling listed in PILOT-B6 and PILOT-F8.
- With no AI model connected, every conversation goes to a person. With no Stripe, Twilio or Amazon Location account, the fakes are refused in production, so those features stay off.

### On hold

- The AI agents in the menu: epic #745 with #744, #738 to #742 and #410. New tasks, by the owner's decision.
- #743, connecting real AI models: no paid AI for now.
- #644 (nightly demo build on Fargate) and #672 (customer portal pages): closed.
- `ecs:ListTasks` for the release role: not needed for now.
- All of v1.0, and the parts of the pilot that were not in flight: see the queue, ["On hold and closed"](milestones/pilot/queue.md#on-hold-and-closed-at-the-end-of-development).

### Needs the owner

- MVP-I5 item 1 (a colleague invited by hand) and item 4 (SES production access, so emails reach real inboxes).
- The other SES steps of #636: the tests with the SES mailbox simulator, and optionally removing the old identity in Oregon. The owner confirmed the subscription of `EmailFeedback` on 2026-12-24.
- To use AI in production: an OpenRouter key with a spend limit, Bedrock access to the model, the embeddings container online, and the daily cost limit per company (#743).
- To take card payments, SMS and real positions: a Stripe account with Connect, a Twilio account with the SMS registration, and Amazon Location access.
- Staging in AWS for PILOT-I4 and I6 (paid resources).
- Texts for customers with a lawyer: terms, privacy, the sentence about SMS, and the text that tells a visitor they talk to an AI.
- The answers in [open questions](OPEN_QUESTIONS.md), and the issues labelled `needs-owner`.

### Next, after the close-out

Only after development is closed, on the owner's Mac (owner's asks of 2026-12-23 and 2026-12-24):

1. Clean caches that rebuild themselves: the npm cache, `.next`, and build and test caches. Personal files, projects and anything uncertain stay untouched. Report what was removed and the space freed.
2. Make the Mac faster, because it runs very slowly.

## Done

- `infra/`: two CDK stacks in `us-east-1`. `ProrabBase` holds the DNS zone, the email domain and the image repository. `Prorab` holds the network, database, files, application, worker, release task and alarms.
- The name servers of `prorabagent.com` point to Route 53. The website `prorabagent.com` and `www` still run on Vercel through records in the zone.
- SES: the domain `prorabagent.com` in `us-east-1` is verified, DKIM too. SES still runs in the sandbox.
- `npm run release` and `npm run release:database` exist and ran once.
- Version `2919187e01a2` (`main` up to #120) is online at `https://app.prorabagent.com` since 2026-12-19 09:50 UTC. `/health`, the home page and `/account/sign-in` answer 200. HTTP goes to HTTPS. Application and worker run 1 of 1.
- Uploads work online since #89, and each release checks them again the way a browser uploads: the CSP of a company page names the bucket, the bucket answers the CORS preflight of `https://app.prorabagent.com`, and a signed `PUT` from that origin stores the file.
- `docs/operations.md` describes release, going back, alarms, repeating a failed event and restoring a backup.

SES production access was refused on 2026-12-18 because the request had no use case. On 2026-12-19 the owner answered the support case 179757942200800 with the use case; the answer of AWS comes by email. Until then SES sends only to verified addresses, which blocks items 1 and 4 below.

## Left for MVP-I5

| # | Item | Needs AWS access |
|---|---|---|
| 1 | An invited owner signs up with the sign-up code, invites a colleague and takes a real job to a paid invoice, by hand | Only to read the code |
| 2 | Done 2026-12-19: a copy of the running task definition whose `/health` answered 500 was set on the service `App` at 03:41 UTC. ECS started it three times, the load balancer found it unhealthy each time, and the circuit breaker rolled back to the running version at 04:07. `/health` of the site answered 200 all 304 times, every 5 seconds, from 03:41 to 04:08. The broken task definition was deregistered | Yes |
| 3 | Done 2026-12-19: a backup was restored into a new database in 9 minutes, `available` after 30; the times are in [operations](operations.md#restoring-a-backup). The test database was deleted | Yes |
| 4 | Emails reach the inbox in Gmail and Outlook. First ask for SES production access in the SES console | Yes, and the owner |
| 5 | Done 2026-12-19: the site was stopped at 02:20 UTC, and `SiteDown` came at 02:30 and its end at 02:34. The worker was stopped at 03:13, and `WorkerStopped` came at 03:24 and its end at 03:26. Each message reached the inbox. Both came about 10 minutes after the stop, because CloudWatch judges missing values late; the alarms now count a missing value as 0. Stopping the site again shows the new time | Yes |
| 6 | Done 2026-12-19: the owner confirmed the alarm subscription | No, the owner's inbox |
| 7 | Done in #69: [changing a company](operations.md#changing-a-company) and [deleting a company](operations.md#deleting-a-company). After its merge, run the release twice: the first adds the secret of the purge login, the second makes the login (`release:database` says so) | No, only to run them |
| 8 | Done 2026-12-18: #67 and #68 merged, #53 closed (all its commits are in `main`). The release of `be3662e` waits for the owner's approval in GitHub | No |

The image now installs OpenSSL, so Prisma no longer warns during the build. This reaches the site with the next release.

## Releases run on GitHub

Since 2026-12-18 the workflow `Release` (`.github/workflows/release.yml`) runs `npm run release` on GitHub. A merge to `main` starts it, and so does Run workflow in Actions; each run waits until the owner approves it in the environment `production`. It reaches AWS through the role `prorab-github-release` (stack `ProrabGitHub`), with no keys. See [release](operations.md#release).

So a release, and going back to an older commit, need only the GitHub app on a phone.

## Decided without the owner, 2026-12-19

The owner allowed merges with green checks and releases of `main` overnight. These small decisions were taken then; each can be undone:

- A release that waits for approval holds the group `release`, so a newer one stays pending. Before approving, cancel the older waiting runs, then approve the newest run on a `main` whose CI is green.
- #62 is closed: the migration `line_amounts` ran online without a failing row.
- `e2e/customers.spec.ts` waits for the tab History before axe checks the page. Waiting for it showed a bug: the history of a customer did not show a new note until a reload. Fixed in #94.
- The alarms `SiteDown` and `WorkerStopped` count a missing value as 0 (#99), because CloudWatch judged missing values late. The alarms are deployed and OK.
- `identity.test.ts` holds the older sign-up email only while no other test file has it (#100).
- Reviews of the merged pilot code (#69, #74, #75, #76, #78, #81) found faults that a test could show. Each is fixed with a test that failed first:
  - #102: widget tokens and limits;
  - #104: linking a customer in range, length of a visitor name, two requests at once, the reopen timer;
  - #106: the worker and live updates survive a lost database connection, and retries wait their full delay;
  - #108: New lead emptied the board, keys behind a dialog;
  - #111: a passing failure removed the chat button, and the widget was never marked as seen;
  - #113: sessions of a purged company, and changes to a closing company.

  Later the same night, reviews of the MVP modules, each fault again with a test that failed first:
  - #117: finance, the due date of a changed draft and the lock order of a payment;
  - #120 and #122: schedule, the range of each reader, and no free times after an employee's last day;
  - #123: CRM, four faults of leads and customers;
  - #125: orders, five faults;
  - #127 and #129: team, ways around the location range of members, and tests of inviting again;
  - #130: account emails held for their whole batch, and a sent email stays sent;
  - #131: catalog, faulty prices and tax rates refused with a field error;
  - #133: the purge stops for a legal hold also after the company entered `purging`;
  - #135: files, the upload of a checked file is deleted only after its attachment commits;
  - #136: the idempotency hash sees DateTime arguments, and two owners cannot take each other out at once;
  - #138: a session cookie that cannot be decoded means no session, not a 500;
  - #140: live updates keep trying after a failed reconnect;
  - #143: a reset link is checked before Argon2id, and reset links end when the password changes;
  - #145: the widget tests that solve proofs of work get time for an unlucky proof (a flaky test);
  - #147: `EventWaits` counts only due events, and a handler that kills the worker ends after its tries;
  - #149: a downloaded file keeps a name with `'`, `(`, `)` or letters beyond ASCII;
  - #150: the chat lets the visitor send again when the message limit ends;
  - #152: the note and payment forms of a visit start empty and with the new balance after a save;
  - #153: a double tap keeps one step, and a step added during a send goes at once;
  - #155: Create draft pressed again while the draft opens makes no second draft;
  - #157: the invoice page counts partly refunded and disputed payments as the server does;
  - #158: a failed check of visits in new time off says so; the remove dialog shows the leads of a member without an employee;
  - #160: editing a customer keeps messenger contacts and contact names;
  - #162: a visit moved to another day in its panel leaves the calendar day;
  - #163 and #165: a two-line need fills a new lead whole, and a lead from the inbox belongs to the customer;
  - #166: archived locations leave the location settings (the mock hid them, the server does not);
  - #168 and #170: a failed check of a company address stops saying Checking; joining after sign-up offers one button when the join failed;
  - #171: a check field with one box keeps a list, so a company with one employee can move a visit;
  - #173: sign out works when the storage of the browser fails;
  - #175: the note field empties after each save, also with a full page of notes;
  - #176: the hourly cleaning goes on when one company fails;
  - #178: two flaky e2e waits (axe before a title, the first open of an invoice), and axe failures show their reason;
  - #181: a step that the server refuses as a whole stops with the reason instead of waiting for ever;
  - #183 and #185: the release stops when it cannot read a stack (it took production for a first release), and going back takes a full SHA;
  - #186: the Issue dialog of an invoice without an order uses the location the server issues from;
  - #187: a conversation filter with an id that is not one answers VALIDATION;
  - #188 and #189: a draft keeps a due date that passed while it waited; a payment cannot name one invoice twice;
  - #190: the widget tests of a limit per minute stay inside one clock minute (a flaky test);
  - #192: the last owner and who takes over are judged from all members, not the search;
  - #193: sign-in shows an error when a proxy answers instead of us;
  - #194 and #195: bookings stay within the range of the person and the location; the last day of an employee ends in the location's zone;
  - #197 and #198: new order lines get ids of the server; filter ids of orders, customers, leads, invoices and payments that are not ids answer VALIDATION;
  - #199: a customer with a draft invoice cannot be archived;
  - #200: a tax or price date with month 13 is a field error, in one shared date check (it corrects #131);
  - #201: the employees search test types again until the address follows (a flaky test).

  #141 (refusing impossible dates in the `Date` scalar) was closed: the commands already answer such a day with a field error, which the scalar would have turned into a top-level error.

  What needs a decision went into issues, listed below.
- The mock makes its examples again after midnight in the zone of the company (#115). The e2e job that ran across midnight in Los Angeles failed all of `work.spec` on `main`.
- Each release was checked after it went online: `/health`, an upload through CSP, CORS and a signed `PUT`, and all alarms OK. A failed check would go back to the previous image with the release workflow.

## Afternoon of 2026-12-19

- The owner renewed the AWS SSO login at about 18:10 UTC. Releases go on with the checks of [release](operations.md#release).
- PILOT-B10 started: `search` (#204). The decided trigram index cannot be used under row security, so #204 does without it; the decision is #205.
- From 18:20 UTC five agents work in parallel: Саша coordinates, merges and releases; Игорь builds the notifications of PILOT-B10, Роман PILOT-B2 Knowledge, Серёжа the search of PILOT-F9, Дима PILOT-F3. Only three helper names were known, so the fourth, Дима, was chosen without the owner.
- The owner decided #57: the nonce of the CSP stays, and pages are not cached statically for now. On #64 he decided to remove the old generators; the wireframe generator and the three checks are still used and stay until he says otherwise.
- Left for the owner on purpose: PILOT-I4 (staging, new hostnames and alarms add AWS cost and account changes) and the online embeddings container of PILOT-B2 under `infra/` (a paid container).

## Night of 2026-12-19 to 2026-12-20

- The owner approved the team's picks on #148 item 3, #177 items 1 to 4, #179 item 1, #184 and #65; they are built and merged. Most other decisions of the table below were made by the team in the owner's absence and recorded on each issue as "decided by team in owner's absence, owner may revisit".
- Team: Саша coordinates, merges and releases; Игорь, Роман, Серёжа and Дима build; Анна Кинг (product manager) triages the QA issues of Стас; a code reviewer in soft mode holds a merge (label `review-hold`) only for a security hole, broken logic or data loss. PRs that touch access, tenancy, money or redirects were reviewed before the merge: #296, #309, #310, #311, #314.
- PRs merged in batches (#290, #291, #298), then one at a time from a queue. All QA issues labelled MVP are closed: #274, #275, #276, #284.
- Online: `3744e1e28a1f` since 01:21 UTC, checked: `/health`, upload, alarms.
- The release of `9dc09ee` failed at the new check for a running release task: the GitHub release role has no `ecs:ListTasks`. The site went back to `98a96006bc6c` by itself and was checked. #307 lets the release go on with a warning; `infra/github.ts` adds the permission, which takes effect when the owner deploys the stack.
- Releases wait while the queue merges: each merge starts a newer release, which cancels the one waiting for CI. Pause merging until a release is online.
- The release loop was stopped at about 01:25 UTC because the SSO login ends at about 02:00. Merges go on; releases go on after `aws sso login --profile prorab`.
- Later in the night, the review issues were worked through, one PR each. Each PR touching access, money, locks or migrations had the code reviewer first:
  - #132 → #320
  - #124 → #319
  - #121 → #323
  - #112 → #324
  - #118 → #322 (the reviewer's question found a balance bug, fixed in e6c4bd3)
  - #114 → #326
  - #109 → #327
  - #103 → #328
  - #107 → #329 (adds the nullable column `outbox_event.claimed_at`)
  - #196 → #321
  - #205 → #331 (team picked option 3: the search stays without a trigram index and the decision text now says so)
  - mock `slots` → #330
  - #169, #159, #154 and #182 were already fixed and are closed.
- The merge queue updates each PR to main and waits for CI, about 12 minutes a PR.
- The pilot was not started: its gate is MVP-I5 Done. Done when 2, 3 and 5 were done on 2026-12-19 (#312 corrects the status). Open: 1 (inviting a colleague, owner) and 4 (SES production access).

Left for the owner from the night:

| Item | Issue |
|---|---|
| `WIDGET_TOKEN_KEYS` as a secret of the app and worker; until then the chat widget answers 404 online | #177 |
| Rolling deploys of the chat: stickiness of the target group or keeping the old chat files | #179 |
| Deploy the stack for `ecs:ListTasks` of the release role | #307 |
| `@confirm` (a second check of identity on sensitive operations) | #142 |
| `/t/none/` links: which page shows them; QA to say | #240 |
| Purge of very large companies (policy per statement, batch deletes; RLS and `app_purge` grant change), and a file uploaded through a link issued before `closing` | #325 |

## Night of 2026-12-20

- Online, in order: `b5bdde150965` (03:07 UTC), `faaa51f2a23a` (04:13), `1ec946028a6d` (05:17). Batch 6 is going out now: #348 (strict CSP with a nonce), #354 and #355.
- Merged: batch 4 (20 PRs), #341, #342 and #356.
- Queued: batch 7 (#362, #365, #358, #360, #352, #361), then #370, #363, #367 and #371.
- Triage against `main`: #240, #179, #134 and #177 have no code left for the team. What is left is for the owner, below.

Left for the owner:

| Item | Issue |
|---|---|
| Rolling deploys of the chat: sticky sessions on the target group, or keep the old chat files | #179 item 4 |
| `terms_acceptance` rows after a purge: keep, keep without names, or delete | #134 item 1 |
| `WIDGET_TOKEN_KEYS` as a secret of the app and worker; until then the widget answers 404 online | #177 |
| Purge of a large company: policy per statement and batch deletes (RLS and grant change) | #325 |
| Minor notes of the code reviewer on the PRs of the night (closed; read when convenient) | #337 |
| A `closing` company: the chat keeps answering, but rule 7 and multi-tenancy say only `active` | #346 |
| Error texts without a limit or a next step | #353 |
| MVP-I5 item 1: invite a colleague on production | MVP-I5 |
| MVP-I5 item 4: waits for SES production access | MVP-I5 |
| Hand tests of MVP-F3 and MVP-F6: see `docs/milestones/mvp/hand-tests.md` once #367 merges | #367 |
| `/t/none/` links: which page shows them? | #240 |

## Day of 2026-12-20

- Prod bugs on `085a593dcef7`: Get started Continue and Location Save failed on old location rows (hidden `businessHours` with `"sun": null`, lowercase country). Zod blocked Save with no message. Rolled back to `1ec946028a6d` at 16:55 UTC (no migrations in between; health, upload check and alarms fine). Fix: #472, out with batch 10.
- "Dashboard shows only visits": not a bug, the widgets were never built. Анна Кинг wrote slices D1 to D12 (#485 to #496); dashboard is priority one.
- Стас's saved login: 12 hours idle expiry, not a bug. He needs a fresh QA storage state.
- Release gate (owner demand): no release unless the `@release-gate` Playwright tests pass on a production build with strict CSP for that commit. Batch scripts enforce it.
- Flaky mock tests on main (orders SO-2 hold, inbox count race): #502.

## Owner asks, start now

The pilot started on 2026-12-20. These items come from the owner and take time, so ask for them first. The team builds with fakes meanwhile. Details are in [readiness](milestones/pilot/readiness.md#outside-items).

- Twilio account with the company registered for SMS: weeks, the carriers decide.
- Stripe platform account with Connect: days; test mode is enough to start.
- OpenRouter key with a monthly spend limit: spends money.
- Claude Haiku 5.5 in Amazon Bedrock, `us-east-1`: an AWS access change.
- Legal texts for customers: terms, privacy and the sentence about SMS.
- The 40 questions for the knowledge check of PILOT-B2.

## Waiting for the owner

Decisions that the reviews of 2026-12-19 left, each with its issue. The faults that needed none are fixed in PRs.

| Decision | Issue |
|---|---|
| Security settings of production: refuse the example widget key, duplicate key ids, the purge login in the app and worker | #177 |
| Serve only the widget routes on the widget host | #179 |
| SMTP with `requireTLS` | #148 |
| "An answer is being written" while no AI answers (PILOT-F1 decides it shows) | #151 |
| When a chat makes its lead; a contact left after resolution | #105 |
| Terms acceptance after a purge; a country change and issued invoices | #134 |
| Issuing a draft whose due date passed | #118 |
| A timer whose effect refuses: drop or keep retrying | #137 |
| DateTime without a zone, BigInt as a JSON number | #142 |
| Rollbacks and releases in one concurrency group, `--back` and the migration waiter | #184 |

- SES production access: the answer of AWS to the support case. Then items 1 and 4 of MVP-I5.
- Stopping the site once more shows how soon `SiteDown` comes with #99, about 3 minutes expected. It stops the site, so it waits for the owner.
- #65: how Next.js may change `AGENTS.md`.
- Findings of the reviews that need a decision about behaviour or a larger change, none urgent before the first company:
  - #103: paging and cost of the widget API;
  - #105: handoffs and when a chat makes its lead;
  - #107: wakes of the worker and knowledge jobs across workers;
  - #109: refreshes of the inbox;
  - #112: unread AI answers and feedback of the chat;
  - #114: access while a company is purged, and the cost of the purge;
  - #118: finance;
  - #121: schedule;
  - #124: CRM;
  - #126: orders;
  - #128: rules of the team;
  - #132: catalog;
  - #134: company: terms after a purge, a country change and issued invoices, the lists of kept tables;
  - #137: platform: a timer whose effect refuses, repeated event ids, smaller conventions;
  - #142: graphql, live and pages: DateTime without a zone, BigInt as a number, public page errors;
  - #144: identity: the hold of account emails, a failed newer email, email change against a sign-up;
  - #146: scripts: the two-step release of the purge login, widget watchers in dev;
  - #148: events, files, email: a hung handler, `last_error`, SMTP without `requireTLS` (a security setting);
  - #151: chat widget, with one decision: "An answer is being written" shows although no AI answers yet (PILOT-F1 decides it shows);
  - #154: orders and work pages: a refused step blocks the queue, steps of a stopped visit are lost on Remove;
  - #156: invoice and payment pages: the location and due date of the preview, more than 50 open invoices;
  - #159: team pages: lists built from a search, fixed list sizes;
  - #161: calendar and customer pages;
  - #164: inbox and leads pages: Load more lost on each message, a lead not linked to its conversation;
  - #167: settings and services pages: a product opens as a service, a future tax rate shows as current;
  - #169: account pages: sign-up after an expired invitation, an expired email-change link;
  - #172: shared UI: one idempotency key after a lost answer, passwords in the sign-in draft;
  - #174: company shell: a failing menu badge breaks every page, the inbox badge goes stale;
  - #177: platform config, with security settings for the owner: the example widget key passes in production, duplicate key ids, the purge login in the app;
  - #179: widget routes, with one security decision: the whole app answers on the widget host;
  - #182: answers of the mock that differ from the server and hide faults of the pages;
  - #184: the release workflow and script: a rollback cancelled by a push, the migration waiter;
  - #191: flaky e2e tests, with a likely common cause: a first keystroke before the page itself has hydrated;
  - #196: calendar, board and drawer components: a visit across midnight, keyboard drags past midnight.

## What needs AWS access

AWS access means the SSO profile `prorab` on the owner's Mac (`aws sso login --profile prorab`), or the AWS console. A web session has neither.

Through GitHub, without AWS access:

- A release: merge to `main`, or Run workflow, then approve.
- Going back: Run workflow with "Commit to go back to", then approve.

Only with AWS access:

- Changing or deleting a company with `npm run company:change`, `company:close` and `company:purge` in the release task.
- Reading the sign-up code from Secrets Manager (stack output `SignUpCodeSecret` of `Prorab`).
- Alarm tests: setting the desired count of the services `App` and `Worker` to 0 and back.
- Restoring a backup in RDS.
- Repeating a failed event with `aws ecs run-task`.
- Logs in CloudWatch, the SES console and the request for production access.
- Changing the access of GitHub: `npx cdk deploy ProrabGitHub`.

A web session can:

- Change code, tests and documents, and open pull requests.
- Run the tests of `infra/` (`infra/stack.test.ts`); they need no account. `npx cdk synth` needs the account, so it runs only with AWS access.
- Check the site from outside, for example `curl https://app.prorabagent.com/health`.
- Write the missing sections of [operations](operations.md).
