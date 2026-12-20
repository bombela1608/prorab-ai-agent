# MVP: Integration

The real server replaces the mock, path by path. The last story puts the MVP online.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

## MVP-I1 One contract

As a developer, I notice a broken contract before anyone uses it.

**Status:** Done 2026-12-16 · **Needs:** B1

**Read first:** [API](../../api/README.md), [MVP transitions](../../state-machines.md#mvp-transitions)

**Build**
- Code generation from the schema into `src/generated`, not stored in Git.
- `src/mocks`: a mock server from the same schema, with fixtures for `alpha`.
- `src/mocks/real-operations.ts`: the list of operations that already use the real server.

**Behaviour**
- With `MOCK_API=1` an operation goes to the mock, unless it is in the list. Without it everything goes to the real server.
- The mock checks input types, keeps changes in memory until a restart, and can answer with each error code. The header `X-Mock-Error: CONFLICT/time_taken` asks for a code and a reason.
- An operation with `@transition` changes the status in the mock as in [MVP transitions](../../state-machines.md#mvp-transitions). An event that is not allowed returns `INVALID_TRANSITION`. `allowedEvents` comes from the same table and the role of the person.
- The mock checks no guards and runs no effects on other records. If an event has several next statuses, it takes the first row. `X-Mock-Error` shows the refusals.
- Totals, taxes, balances and free times are fixed values from the fixtures. They do not follow a change.
- Server and browser use the same generated types.

**Decided**
- The mock contains no business rules. What needs them, such as equal balances on all pages, is tested in the integration stories.
- An integration story tests its operations with the real server: the project `integration` of `playwright.config.ts` runs its specs against a production build on port 3001, with the database, the worker and Mailpit, while the other specs keep using the mock. With `MOCK_API=1` sign-in and pages use the mock, so a real operation in the list would run without a real session. Changed with the owner on 2026-12-17, in MVP-I2. The list stays for a later move of single operations, and the mock for Storybook and the page tests.
- `MOCK_API` has no effect in a production build.
- Code generation also writes a list of all operations of our pages with their hash. In production the GraphQL endpoints accept only these.
- The fixtures contain one record in every status, so each page can be seen in each state.

**Done when**
1. Renaming a field that is in use makes `npm run check` fail and names both places.
2. Each MVP page opens with the mock and no database.
3. Confirming an order in the mock shows it as confirmed, with other allowed events. Confirming it again returns `INVALID_TRANSITION`.

## MVP-I2 From sign-up to a working team

As an owner, I create the company, and my team starts working in it.

**Status:** Done 2026-12-17 · **Needs:** F2, F3, F4, B3, B4; for services also B6

**Build:** real operations of these stories; `e2e/onboarding.spec.ts`, `e2e/roles.spec.ts`

**Behaviour**
- One path: sign-up, link from the mailbox, company, opening hours, service, invitation, the colleague's sign-up and first page.
- A change of role or a removal works with the next click of that person.
- Removing a member without open work ends their access. Handing over visits is tested in MVP-I3.
- The address of another company shows "not found" to a signed-in person.
- An old or withdrawn invitation, and one opened with another login, end in an understandable page.

**Decided**
- `e2e/roles.spec.ts` reads the permissions table. It is not a list written by hand.
- Emails are read from Mailpit through its API.

**Done when**
1. `e2e/onboarding.spec.ts` passes without prepared data.
2. `e2e/roles.spec.ts` opens each page with each role, and calls each forbidden operation directly.
3. Both companies of the example data are open in two browsers, and no page shows a record of the other.

## MVP-I3 A visit, office and phone

As a team, we plan a visit, and the specialist completes it.

**Status:** Done 2026-12-17 · **Needs:** F6, F7, F8, B7, I2

**Build:** real operations of these stories; live updates in `src/platform/live`; `e2e/visit.spec.ts`

**Behaviour**
- The office plans a visit. It appears on the specialist's phone. Each step on the phone appears in the calendar within 2 seconds.
- If two people choose the same time, the second sees that it is taken and gets the nearest free times.
- After a lost connection, calendar and phone load what they missed.
- Removing a member with open visits gives those to the chosen person who is free then. The others stay, and the page links to them.

**Decided**
- Live updates are GraphQL subscriptions over server-sent events. They carry ids and status. The browser loads the rest with a query, so access is checked again.

**Done when** `e2e/visit.spec.ts` covers: plan, move, refused move, move by another person, all steps on the phone, steps reported by the office, steps without a connection, customer absent, return visit, time off over a visit, removing a member with one visit that can be handed over and one that cannot, cancel.

## MVP-I4 From request to paid invoice

As an owner, I take one request all the way to the money.

**Status:** Done 2026-12-17 · **Needs:** F5, F9, B8, I3

**Build:** real operations of these stories; `e2e/request-to-payment.spec.ts`

**Behaviour**
- Lead, order, visit, draft invoice, issue, email with PDF, part payment, rest, closed order. Nothing is entered twice.
- Cash taken before the invoice exists reduces its balance when it is issued.
- Photos and cash added on the phone during the visit appear on the order and the invoice.
- Customer, order and invoice show the same numbers at each step.

**Done when**
1. `e2e/request-to-payment.spec.ts` covers the path, and also: a returned check, cash that covers the whole order, a voided invoice and its replacement, an invoice without an email, a failed email that is sent again, an order cancelled before and after the visit started.
2. The text of the PDF from Mailpit contains number, lines, tax and total of the invoice.
3. After each step of issue, part payment, rest and take back, the list, the invoice, the order and the customer show the same balance.
4. `MOCK_API` is no longer needed for any page.

## MVP-I5 Going online

As a developer, I put the tested MVP online and can take a release back.

**Status:** In progress. Online since 2026-12-18: version `a67c0b32a590` at `app.prorabagent.com`. "Done when" 1: the job to a paid invoice was done by hand on 2026-12-19 (see below); inviting a colleague is still to check. "Done when" 2, 3 and 5 were done on 2026-12-19, with the times in the [handoff](../../handoff.md). "Done when" 4 waits for SES production access · **Needs:** I2, I4

**Read first:** [hosting](../../tech-stack.md#hosting), [architecture](../../architecture.md#online)

**Needed from the owner**

| Item | Note |
|---|---|
| Domain | `<platform>` in all documents. Given on 2026-12-17: `prorabagent.com`, registered at Vercel; set in `infra/cdk.json` |
| AWS account | One account |
| Amazon SES approval to send to any address | Ask for it when step 5 starts. The answer is not certain |
| Terms and privacy policy | With a version name |
| Address for alarms | Email or phone of the person who reacts |

**Build**
- `infra/`: AWS CDK for one container each for application and worker, PostgreSQL, S3, SES, secrets and DNS, with SPF, DKIM and DMARC for the sending domain.
- `npm run release`: image, migration, start of the new version.
- `docs/operations.md`: release, going back, restoring a backup, what to do when an alarm comes, repeating a failed event, changing the name, country or currency of a company on request, deleting a company on request.

**Behaviour**
- The new version is started next to the old one. If it does not answer `/health` within 2 minutes, it is stopped, and the old one keeps running.
- A migration works with the old and the new version. Removing a column takes two releases.
- The database is saved every day and kept for 7 days. Deleted and replaced files are also kept for 7 days.
- Errors are collected with the company and the version, without personal data.
- If the site does not answer for 3 minutes, the alarm is sent. It is also sent if an event waits longer than 5 minutes, which means that the worker has stopped, or if an event has finally failed.
- All traffic uses HTTPS. Pages run only our own scripts, set by a content security policy.

**Decided**
- Region `us-east-1`. One environment. Staging comes in the pilot.
- A person approves every release. A merge to `main` starts the release workflow, which waits for that approval (changed by the owner on 2026-12-18; before, a person started every release by hand).
- The paid invoice of "Done when" 1 is a payment recorded by hand (cash, check or bank transfer). Online card payment, with the payment link and the public invoice page, comes after the MVP in PILOT-B5 and PILOT-F5 (owner, 2026-12-19).
- Sign-up online needed the code from `SIGN_UP_CODE` until the owner opened it on 2026-12-19 (`SIGN_UP_OPEN` in `infra/stack.ts`). The code stays stored for closing it again.

**Not here:** second zone, CDN, firewall for web traffic, gradual release (v1.0 and later).

**Done when**
1. An invited owner signs up, invites a colleague and takes a real job to a paid invoice. Done by hand.
   - 2026-12-19, by the owner on `app.prorabagent.com`, company Prorab LLC: sign-up, a customer, order SO-1 of $1,500, the visit started and finished, the draft invoice, INV-1 issued and sent by email with its PDF, a cash payment recorded by hand, INV-1 paid and SO-1 closed. Faults found on the way: #233 to #240. Open: inviting a colleague.
2. A version that fails to start does not interrupt the site.
3. A backup was restored into a new database, and the time it took is in `docs/operations.md`.
4. Emails to Gmail and Outlook arrive in the inbox.
5. The site and then the worker were stopped on purpose, and each time the alarm came.
