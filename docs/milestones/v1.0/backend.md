# v1.0: Backend

A company buys, automates, connects, protects and leaves the product without our help. Each story is proven by tests without a screen.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

**For all stories**
- The schema files are [`03-v1.0.graphql`](../../api/graphql/staff/03-v1.0.graphql), [`account.graphql`](../../api/graphql/account.graphql) and [`operator.graphql`](../../api/graphql/operator.graphql). The allowed status changes are in [v1.0 transitions](../../state-machines.md#v10-transitions).
- The rules [for all stories of the pilot](../pilot/backend.md) also count here.
- An event can have several readers: webhooks, workflows, QuickBooks. The handler of the event only writes one row for each reader. Each row is then worked on and repeated alone, so one failing reader never repeats the others.
- A count that is not a limit of the plan, such as 12 stages, returns `GUARD_FAILED` with `too_many`. `LIMIT_REACHED` is only for limits of the plan.
- Time limits are tested with simulated time. The setting `TEST_CLOCK` moves the clock of the application and the worker. The application does not start with it in production.

## V1-B1 Plans, trial, limits

As a developer, I ask whether a company may use a feature, never which plan it has.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [plans and limits](../../multi-tenancy.md#plans-and-limits), [life of a company](../../multi-tenancy.md#life-of-a-company), [subscription](../../state-machines.md#subscription) and [tenant](../../state-machines.md#tenant) workflow

**Build**
- `src/modules/billing`: plans, subscription, use, purchase, emails.
- `src/platform/entitlements`: `can(feature)` and `remaining(feature)`.
- `defineCommand` gets `allowedIn`, the company statuses in which the command works. Without it the command works only in `active`.
- The interface `BillingProvider` with the adapter `stripe`, a fake and contract tests.
- `src/app/hooks/billing`.

Tables: [`plan`](../../data-model/01-tenants-and-billing.md#plan), [`plan_entitlement`](../../data-model/01-tenants-and-billing.md#plan_entitlement), [`subscription`](../../data-model/01-tenants-and-billing.md#subscription), [`entitlement_override`](../../data-model/01-tenants-and-billing.md#entitlement_override), [`usage_counter`](../../data-model/01-tenants-and-billing.md#usage_counter), [`contract`](../../data-model/01-tenants-and-billing.md#contract)
Operations: `subscription`, `plans`, `planChangePreview`, `planPurchase`, `planChange`, `subscriptionCancel`, `subscriptionCancelRevert`, `billingPortalOpen`, `Tenant.entitlements`, `Tenant.closesAt`, `Tenant.deletesAt`, `Tenant.trialEndsAt`, `Tenant.ownerNames`; REST `/hooks/billing`

**Behaviour**

*Trial and payment*
- `workspaceCreate` starts a trial of 14 days without a card. It has the features of Professional, with the limits in the column "Trial".
- `planPurchase` returns the address of Stripe's page. The plan starts with the message of Stripe, never with the browser.
- A failed renewal makes the subscription `past_due`. Everything works for 14 more days. Then it is `expired`, our worker ends the subscription at Stripe, and the open bill there is closed.
- `planChange` works at once. The price difference for the rest of the period is charged today, or credited on the next bill. It is refused with `GUARD_FAILED` and `plan_too_small` while the use is above a limit of the new plan. `planChangePreview` lists each such limit with use and allowed number.
- Cancelling keeps access until the end of the paid period. It can be taken back until then.
- A purchase after `expired` or `cancelled` creates a new subscription without a trial. The company is `active` again, and nothing was lost.

*Limits*

| Feature | Counted | At the limit |
|---|---|---|
| `staff_users` | Members in `active` and `invited` | Inviting and restoring return `LIMIT_REACHED` |
| `integrations` | Connections that are not `disconnected`, without Stripe | Connecting returns `LIMIT_REACHED` |
| `lead_sources` | Active sources of the kinds `web_form`, `chat`, `social`, `marketplace` and `ads` | Adding or activating one returns `LIMIT_REACHED` |
| `requests` | Leads, and orders without a lead, created in the calendar month. Not spam, duplicates and imports | Nothing is refused. The owner is told at 80% and at 100% |
| `workflow_editor` | Yes or no | Saving a workflow that is not from a template returns `LIMIT_REACHED` |

- The `reason` of `LIMIT_REACHED` is the name of the feature.
- Two requests for the last free place are checked one after the other, with a lock on the subscription.
- A lower limit never switches off what exists.

*Read-only*

| In `read_only` | Works | Answers `READ_ONLY` |
|---|---|---|
| Staff | All queries, export, plan, closing, own login, removing members, ending keys and connections | Every other change |
| Customers with a link or sign-in | Reading, paying an open invoice, stopping messages | Booking, moving, cancelling, accepting a quote, chat |
| Website chat | — | `POST /widget/sessions`, so the button does not appear |
| Public API | Reading | Every change |

- Facts are always stored: messages of Stripe about payments, SMS and emails of customers, and a STOP. They appear in the inbox and start no answer.
- Waiting workflow runs are cancelled. No reminder is sent. Connections stop sending and continue when the company is `active`.
- After 90 days in `read_only` the company starts to close.

| Email to the owner | Sent when | Subject |
|---|---|---|
| `trial-ending` | 7 days and 1 day before the end | Your trial ends on {date} |
| `trial-ended` | Trial ended without a plan | Your company is now read-only |
| `plan-payment-failed` | Renewal failed, then 7 and 1 days before the end of access | Payment failed. Please check your card |
| `plan-limit` | 80% and 100% of the requests | {used} of {limit} requests this month |
| `closing-soon` | 30 and 7 days before a read-only company starts to close | Your data will be deleted |

**Decided**
- Our billing uses our own Stripe account, separate from those of the companies. `BillingProvider` is therefore not `PaymentProvider`.
- Our database decides about access. Stripe only reports facts. The worker reads the current state from Stripe and applies it, as in [PILOT-B5](../pilot/backend.md#pilot-b5-card-payments). A comparison each night reports a difference to us.
- The status of the company comes with `findCompany`, so it costs no query. Entitlements are read with one query, and only by commands that need them.
- Every price change is a new row in `plan`. A company keeps its row until it changes its plan. Our plan codes and the ids of Stripe are joined in the code of the adapter.
- Plans are paid by card, monthly or yearly, in US dollars. Bills, card and tax number are handled on Stripe's own page, opened with `billingPortalOpen`. Plans cannot be changed there.
- The month of `requests` follows the time zone of the company, also for a yearly plan.
- A company with a contract has an `active` subscription with `contract_id` and no card. When the contract ends, the worker sends `renewal_failed`, so the owner has 14 days to buy a plan.
- The migration gives each company of the pilot a contract of the kind `pilot`, without limits, until the [agreed day](../../OPEN_QUESTIONS.md#companies-of-the-pilot).
- A request is a lead, or an order without a lead, such as a booking in the chat or portal. So each new demand counts once: a lead that becomes a quote and an order is one request.
- A lead source counts if it creates leads by itself, such as the chat or a web form. A source that a member chooses by hand does not count.
- Stripe does not count as an integration. Otherwise Basic could use either card payments or QuickBooks.
- The prices and the content of Professional are [open questions](../../OPEN_QUESTIONS.md#prices-of-the-plans). The code does not depend on the answers: they are rows in `plan` and `plan_entitlement`.

**Not here:** Enterprise plan sold online, discount codes, additional packages, payment by bank transfer.

**Done when**
1. Every transition of the subscription is tested with simulated time, and the status of the company follows it.
2. A test calls every mutation of all schemas in `read_only` and compares the result with the table. A new mutation is tested without a change of the test.
3. Two members accept an invitation for the last free place at the same time. One gets in.
4. Messages of Stripe Billing played twice and in random order give the same subscription.
5. A company comes back after 89 days in `read_only`, and every record, connection and setting is as before.
6. A STOP by SMS to a company in `read_only` is stored and counts after the company returns.

## V1-B2 Automation

As a developer, I run steps defined by the company safely.

**Status:** Not started · **Needs:** B1, B9

**Read first:** [workflow run](../../state-machines.md#workflow-run), [events](../../api/README.md#events), [PILOT-B8](../pilot/backend.md#pilot-b8-sms-and-email)

**Build**
- `src/modules/automation`: workflows, versions, runs, the list of triggers and steps, templates.
- `src/platform/outbound`: the only place that calls addresses entered by companies.
- The interface `SecretStore` with the adapters `aws` and `file`, a fake and contract tests.
- A group of jobs `workflows` in the worker, 5 at the same time.

Tables: [`workflow`](../../data-model/12-automation-and-integrations.md#workflow), [`workflow_version`](../../data-model/12-automation-and-integrations.md#workflow_version), [`workflow_run`](../../data-model/12-automation-and-integrations.md#workflow_run), [`workflow_step_run`](../../data-model/12-automation-and-integrations.md#workflow_step_run)
Operations: `workflows`, `workflow`, `workflowCatalog`, `workflowTemplates`, `workflowFromTemplate`, `workflowSave`, `workflowTest`, `workflowPublish`, `workflowEnable`, `workflowHookRenew`, `workflowSecrets`, `workflowSecretSave`, `workflowTrigger`, `workflowRuns`, `workflowRun`, `workflowRunCancel`, `workflowRunRetry`, `approvalDecide`; REST `/hooks/workflow`

**Behaviour**

*Definition*
- A workflow has one trigger and a list of steps. A condition has two branches, which join again after it.

```json
{
  "trigger": { "type": "event", "event": "quote.submitted", "when": "record.status == 'sent'" },
  "steps": [
    { "id": "s1", "type": "wait", "minutes": 4320 },
    { "id": "s2", "type": "condition", "if": "record.status == 'sent'",
      "then": [{ "id": "s3", "type": "message_customer", "channel": "auto", "text": { "en": "Any questions about quote {{record.number}}?" } }],
      "else": [] }
  ]
}
```

| Trigger | Starts |
|---|---|
| `event` | With an event of [our workflows](../../state-machines.md), `created` included |
| `schedule` | At an hour on chosen weekdays or on a day of the month, in the time zone of the company |
| `hook` | With a call to `/hooks/workflow` with the key in `Authorization`. Its body, up to 64 KB, is the input |
| `manual` | With `workflowTrigger` |

| Step | Does | Permission of the author |
|---|---|---|
| `condition` | Chooses a branch | — |
| `wait` | Waits for minutes, until a time in the record, or until opening hours | — |
| `ai` | Chooses one of given words, takes fields out of a text, or writes a text | `ai.read` |
| `approval` | Waits for the decision of a person or role, at most 7 days | — |
| `message_customer` | Sends an email or SMS as in PILOT-B8 | `conversation.reply` |
| `notify_member` | Tells a person, a role or the owner of the record | — |
| `task_create` | Makes a task | `task.manage` |
| `note_add` | Adds a note to the record | `note.manage` |
| `lead_assign`, `lead_move` | Changes a lead | `lead.manage` |
| `tag_add`, `tag_remove` | Changes the tags of a customer | `customer.manage` |
| `http_request` | Calls another system with `POST` | `integration.manage` |

- `workflowCatalog` returns every trigger and step with the description of its form, its results and the integration it needs. The editor draws the form from it. V1-B3 adds `slack_message`.
- `workflowSave` accepts an unfinished draft and returns its problems. `workflowPublish` refuses a draft with problems and makes a new version. Running runs keep their version.

*Run*
- A step reads the record again before it starts. So a wait of 3 days never acts on old data.
- Each step saves its result before the next one starts. A repeated event starts no second run.
- A failed step is repeated after 10 seconds, 1 minute and 10 minutes. Then the run is `failed`, and the author is told. A person can continue it from the failed step.
- A step that calls outside carries its own id: `Idempotency-Key` for `http_request`, `Message-ID` for email, a question to Twilio for SMS. If it cannot be known whether a call arrived, the run stops with `result_unknown`, and a person decides.
- A run acts as `workflow` and has the permissions that the person who published it has now. If this person has left or lost the permission, the run fails with `author_not_allowed` in `WorkflowRun.error`, and the owner is told. The word is kept in `workflow_run.context`.
- A change made by a run carries the run. If it starts other workflows, their `depth` is one higher. At depth 5 no further workflow starts, and the owner is told.

*Messages to customers*
- The purpose is `reminder`. Consent, quiet hours, STOP and the link to unsubscribe count as in PILOT-B8.
- A customer gets at most 3 messages of workflows a day, and not the same step of the same workflow twice for one record.

*Test*
- `workflowTest` runs the draft with a chosen record or with example data. It calculates conditions, shows texts as they would be sent, and calls AI. It changes, sends and waits for nothing.

| Template | Trigger | Does | Settings |
|---|---|---|---|
| `lead-reply` | Lead created outside opening hours | Message to the customer | Text |
| `quote-follow-up` | Quote sent | Waits, then a message if the quote is still open | Days, text |
| `review-request` | Order completed | Waits, then a message that asks for a review | Hours, address of the review page, text |
| `invoice-overdue` | Invoice overdue | Task for finance | Days, person |
| `lead-waiting` | Lead created | Waits, then tells a person if the lead is still new | Minutes, person |

**Decided**
- Conditions are CEL expressions. They cannot run code. They read `trigger`, `record` and the results of earlier steps, take at most 10 ms, and fail the step on an error.
- `record` is the record as the API returns it for the author. Own fields are in `record.custom`.
- At most 100 steps per run, 5 workflows that start each other, 50 workflows per company, and 2,000 runs per company in a day. Above the daily number no run starts until midnight, and the owner is told once.
- A run is at most 90 days old. Runs and their steps are deleted 90 days after their end.
- Reminders of visits and invoices stay the fixed ones of PILOT-B8. There is no template for them, so a customer is never reminded twice.
- `ai` uses the model of PILOT-B3, has no tools, and returns only values of the described form. It never sees documents. Text written by AI goes to a customer only after an `approval` step. `workflowPublish` checks this.
- `src/platform/outbound` allows only `https` on port 443. It resolves the name once, refuses private, local and cloud addresses, and connects to exactly the checked address. It follows no redirect, waits 10 seconds and reads at most 1 MB.
- The keys in headers of `http_request` are saved with `workflowSecretSave` in the `SecretStore`. The definition, the history and the test show only their name.
- The key of a hook is the proof. It has 256 random bits and goes in the header `Authorization: Bearer <key>`, never in the address, because addresses are written to access logs. It is shown once, and `workflowHookRenew` makes a new one. A hook accepts 60 calls a minute.
- Steps in the list are kept in `graph`, the trigger in `trigger`.

**Not here:** Code written by companies, loops, steps at the same time, sending marketing, money and bookings as steps.

**Done when**
1. The worker is stopped in the middle of 100 runs, and no step happens twice.
2. Two workflows that start each other stop at depth 5, and the owner is told once.
3. A test calls `outbound` with a private address, a name that changes its address between check and call, a redirect to a cloud address, and an answer of 1 GB. All are refused, and the worker keeps running.
4. A workflow published by a person with the role operations fails after this person gets the role HR.
5. A quote is accepted during the wait of `quote-follow-up`. No message is sent.
6. Each template runs from its trigger to its result, and after STOP no SMS is sent.
7. A key entered for `http_request` is in no table, log, history or answer of the API.

## V1-B3 QuickBooks and Slack

As a developer, I add an integration by writing one adapter.

**Status:** Not started · **Needs:** B2

**Read first:** [integration connection](../../state-machines.md#integration-connection), [interfaces](../../architecture.md#interfaces), [finance](../../data-model/07-finance.md)

**Build**
- `src/modules/integrations`: connecting, waiting records, history.
- The interface `Integration` with the adapters `quickbooks` and `slack`, a fake and contract tests.
- The step `slack_message` in the list of V1-B2.

Tables: [`external_ref`](../../data-model/12-automation-and-integrations.md#external_ref), [`sync_item`](../../data-model/12-automation-and-integrations.md#sync_item), [`sync_log`](../../data-model/12-automation-and-integrations.md#sync_log); column `token_expires_at` in [`integration_connection`](../../data-model/12-automation-and-integrations.md#integration_connection)
Operations: `integrationProviders`, `integrationConnect`, `integrationDisconnect`, `integrationSettingsSave`, `integrationOptions`, `syncCounts`, `syncItems`, `syncLog`, `syncRetry`, `syncResolve`; REST `/oauth/{provider}/callback`

**Behaviour**

*Connection*
- The owner signs in at the provider and comes back to our page. The answer is accepted only with the state that we made for this member and company, within 10 minutes.
- Keys of other systems are kept in the `SecretStore`, not in the database.
- Keys are renewed before they end, by one worker at a time. If the provider refuses them, the connection is `needs_reauth`, the sync stops, and owner and admins are told.
- Connecting again accepts only the same account. Another account is a new connection.
- Disconnecting ends our access at the provider and deletes the keys. What was sent stays there. For Stripe it also removes the payment links, and open payment pages are closed.

*QuickBooks*

| Record | Sent when | Becomes |
|---|---|---|
| Customer | With their first invoice, then after each change of name or contacts | Customer |
| Invoice | Issued. Voided | Invoice. Voided invoice |
| Payment | Received, for its part on invoices. Taken back | Payment. Voided payment |
| Credit note | Issued | Credit memo, put on the invoice |

- Each is sent once. `external_ref` stores the pair of ids, and our id is the `requestid` of the call, so a lost answer creates no second record.
- The order is customer, invoice, payment, credit note. A record waits while one that it needs is missing.
- `sync_item` holds one row for each record that has to be sent, so several changes become one call. After an outage everything that waits is sent in the right order.
- A customer is matched by email, then by exact name. Exactly one result is used. With none a new customer is created. With several, the record waits for a person.
- A service is matched in the settings of the connection. The owner can name one item of QuickBooks for all services without their own. Without it, the invoice waits for a person.
- Numbers, lines, tax and total are those of our invoice. If QuickBooks calculates another total, the invoice waits for a person.
- Refunds, disputes, write-offs and credit that is on no invoice are not sent. They are listed with `enter_by_hand`, with amount and date, until a member marks them as done.
- Only invoices that were issued on or after the chosen start day are sent, with their payments and credit notes. `syncCounts` tells their number before anything is sent.

| Reason for waiting | What helps |
|---|---|
| `several_matches` | Choose the customer |
| `item_missing`, `account_missing` | Name the item or account in the settings |
| `total_differs` | Correct the tax settings in QuickBooks |
| `name_taken` | The name belongs to a supplier or employee there. Choose another |
| `period_closed` | The books of this day are closed. Enter it by hand |
| `enter_by_hand` | Enter it in QuickBooks, then mark it as done |

*Slack*
- A workflow posts a text to a chosen public channel. A private one must first invite our app.
- If the channel is gone or archived, the step fails with `channel_missing`.

**Decided**
- QuickBooks receives data from us. Changes made there do not come back, and we never read or correct them.
- A record without a matching item in QuickBooks waits for a person. It is not guessed.
- One company of QuickBooks and one workspace of Slack per company.
- Payments go to the account that the settings name for each method.
- A failed call is repeated as in MVP-B5. After the first failure the connection is `degraded`, and after one hour owner and admins are told. While it is `degraded`, one attempt is made every 15 minutes.
- `sync_log` is kept for 90 days.
- Slack does not recognise a repeated call. If an answer is lost, the step stops with `result_unknown`.
- Stripe from PILOT-B5 stays as it is and is only shown on the same page.

**Not here:** CRM and ERP systems, changes from QuickBooks to us, taxes by QuickBooks, buttons in Slack (later).

**Done when**
1. QuickBooks is switched off for a day with 500 changed records, and afterwards every record exists there once.
2. The connection is cut after the request and before the answer, for each kind of record. Nothing exists twice.
3. Two workers renew the same key at the same time, and the connection stays `connected`.
4. Each reason in the table is caused once in a test company of QuickBooks and repaired from our side.
5. An invoice with a paid deposit, a credit note and two payments has the same balance in QuickBooks.

## V1-B4 Public API

As a developer of another company, I connect my own system.

**Status:** Not started · **Needs:** B2, B5

**Read first:** [API](../../api/README.md), [REST](../../api/openapi.yaml), [permissions](../../api/permissions.md)

**Build**
- `src/app/api-public`: REST under `/v1` and GraphQL under `/graphql`, answered only on the hostname `api.<platform>`.
- `src/modules/developers`: keys, webhooks, deliveries.

Tables: [`api_key`](../../data-model/02-identity-and-access.md#api_key), [`webhook_endpoint`](../../data-model/12-automation-and-integrations.md#webhook_endpoint), [`webhook_delivery`](../../data-model/12-automation-and-integrations.md#webhook_delivery)
Operations: `apiKeys`, `apiKeyCreate`, `apiKeyRevoke`, `webhookEndpoints`, `webhookEndpointSave`, `webhookEndpointDelete`, `webhookSecretRenew`, `webhookDeliveries`, `webhookReplay`; REST `/v1/...` without `/v1/stock-levels`

**Behaviour**

*Keys*
- A key has a name, chosen permissions and a last day. The last day is at most 1 year ahead, and 1 year if none is chosen. The key is shown once. Our database keeps its hash and the first 8 characters.
- Nobody can give a key a permission that they do not have themselves. The range of a key is the range of the member who made it.
- On each request a key has only the permissions that it was given and that its maker still has now. This costs no extra query, because the membership is read with the key.
- When the maker leaves or loses `api.manage`, the key is revoked with the reason `creator_left` or `creator_lost_permission`, and the owners are told.
- Some permissions cannot be given to a key: `billing.*`, `tenant.close`, `tenant.export`, `member.manage`, `api.manage`, `support.manage`, `customer.privacy`, `sso.manage`, `analytics.export`, `integration.manage` and `audit.manage`. `GET /v1/events` needs `events.read`, which only keys have.
- Revoking works with the next request. `last_used_at` is saved at most once a minute.
- A wrong, old or revoked key gets `401`, with the same text.

*Calls*
- REST and GraphQL call the same commands and queries as the pages, so the same rules, limits and messages count. The actor is `api_key`.
- The same request with the same `Idempotency-Key` changes data once.
- A key may send 10 requests a second, and a company 20 with all its keys. Above that the answer is `429` with `Retry-After`.
- `POST /v1/appointments` holds the time and confirms the visit in one step. It needs an order. An order in `requested` is confirmed with it.
- `GET /v1/events` returns the events of the last 30 days in the order in which they were stored, for catching up after an outage.

*Webhooks*
- An address gets the chosen kinds of events, such as `invoice.*`. The body is the [event](../../api/README.md#events), with ids and status and without personal data.
- A delivery is confirmed by any `2xx` within 10 seconds. Otherwise it is repeated after 10 seconds, 1 minute, 10 minutes, 1 hour and 6 hours.
- If no delivery to an address succeeded for 3 days, it is switched off, and owner and admins are told. `webhookReplay` sends one delivery again, with the same id.

**Decided**
- REST for common records, GraphQL for everything, both with the same key.
- Keys look like `prk_live_` and 32 random characters. Scanners of public code can find this form.
- Deliveries are signed as in the open specification Standard Webhooks, so receivers can use its libraries. The secret is in the `SecretStore` and is shown once. After `webhookSecretRenew` both secrets sign for 24 hours.
- Webhooks go through `src/platform/outbound`.
- A key belongs to the company and acts for the member who made it. The page shows who made it.
- The limit costs one statement on `rate_limit` per request, the key with the membership of its maker one query.
- GraphQL queries with a key are limited as in the [conventions](../../api/README.md#graphql-conventions). Introspection is open on `api.<platform>` and closed everywhere else.
- Deliveries are kept for 30 days. A company has at most 10 addresses and 20 keys.
- The description of REST is public at `api.<platform>/openapi.json`. It contains only `/v1` and the parts that work.

**Not here:** Own clients in several languages, sign-in of other products for our customers, apps in Zapier or Make.

**Done when**
1. The tests of the commands run again through REST and GraphQL and give the same results.
2. A test calls each path of `/v1` with each permission and with a key of another company.
3. A revoked key is refused with the next request on every running copy of the application.
4. A receiver that is switched off for 8 hours gets each event once after `GET /v1/events`, and can tell repeated ones by the id.
5. A delivery is accepted by the official library of Standard Webhooks, and refused after one character was changed.
6. A key made by an admin limited to one location reads no record of another location. After the admin loses `api.manage`, the key is refused, and the owners are told.

## V1-B5 Second factor and access log

As a developer, I make a stolen password useless.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [MVP-B3](../mvp/backend.md#mvp-b3-sign-up-and-sign-in), [identity](../../multi-tenancy.md#identity), the paths under `/auth` in [openapi.yaml](../../api/openapi.yaml)

**Build**
- `src/modules/identity`: factors, passkeys, Google, confirming again, accepting new terms.
- `src/platform/audit`: `defineCommand` gets `audit`, which writes the entry in the same transaction.
- The interface `Encryptor` with the adapters `kms` and `local`, a fake and contract tests.

Tables: [`auth_factor`](../../data-model/02-identity-and-access.md#auth_factor), [`auth_challenge`](../../data-model/02-identity-and-access.md#auth_challenge); columns `mfa_at` and `confirmed_at` in [`user_session`](../../data-model/02-identity-and-access.md#user_session)
Operations: `auditLog`; account `mfaSetupStart`, `mfaSetupConfirm`, `passkeyAddStart`, `passkeyAddFinish`, `factorRemove`, `recoveryCodesRenew`, `providerUnlink`, `termsAccept`, `Account.termsDue`; REST `/auth/mfa`, `/auth/passkey/options`, `/auth/passkey/sign-in`, `/auth/confirm`, `/auth/oauth/google`, `/auth/oauth/google/callback`

**Behaviour**

*Second factor*
- A login that is owner or admin in any company needs a second factor. Others can have one.
- Sign-in with a password answers `mfa_required` if a factor exists, and `mfa_setup_required` if one is missing but needed. Until the second step is done, the session opens only the pages for it.
- A person who becomes admin or accepts such an invitation sets up the factor before the company opens. Sessions that exist are asked with their next request.
- The factors are an authenticator app and passkeys. With the first one, 10 recovery codes are made. Each works once, and a new set replaces the old one.
- A code of the app works once. 5 wrong codes end the attempt, and 10 in an hour lock the second step for an hour.
- A passkey signs in alone, because the device checks the person. It counts as both factors.
- Removing the last factor of an owner or admin returns `GUARD_FAILED` with `last_factor`. A recovery code does not count as a factor.
- Every change of password, email, factor and recovery codes, and each use of a recovery code, is told by email.

*Google*
- Google sign-in finds the login by the id at Google, never by the email alone.
- If a login with this email exists and is not joined, the page asks for its usual sign-in first. Then both are joined.
- Without a login, a new one is created, if Google has verified the email. The person accepts the terms before anything else.
- After Google our second factor is asked as after a password. `providerUnlink` is refused for the last way to sign in.

*Confirming again*
- These need a confirmation within the last 10 minutes: plan and payment, export, closing, keys, webhook addresses and their secrets, BI credentials, second factor, email and password, giving someone the role owner or admin, support access, connecting and disconnecting an integration. Otherwise they return `FORBIDDEN` with `confirm_identity`, and nothing changes.
- The same counts for `paymentRefund`, `creditNoteIssue`, `reportExportCsv`, `invoiceSend` to an address that the customer does not have, `ssoConnectionSave`, `ssoEnforce` and `scimTokenCreate`.
- Each of these operations carries the directive `@confirm` in its schema.
- `/auth/confirm` accepts a passkey, a code of the app or the password. A login that has a factor must use the factor.

*Log*
- The log shows who, what, when, from which IP, and the values before and after. These are logged:

| Group | Logged |
|---|---|
| Access | Sign-in and failed second step, for each company of the login. Members, roles, factors, keys, support |
| Money | Refunds, credit notes, void, write-off, payments taken back, prices, prices and discounts on lines of orders and invoices, tax, plan |
| Settings | Settings, booking rules, brand, channels, AI, workflows published, integrations, own fields |
| Data | Export, anonymising, merging, import, closing |

- Secrets are never in it. Contacts of customers appear as "changed", without the value.
- The log cannot be changed. `app_runtime` may only read and add rows, and delete entries older than 2 years. Entries are deleted after 2 years, as in [retention](../../data-model.md#retention), and with the company, as in V1-B6.

**Decided**
- Second factor: authenticator app or passkey. Not SMS.
- Secrets of authenticator apps are encrypted with the `Encryptor`, with a key that the database does not know. Recovery codes are stored as hashes, as passwords are.
- The passkey belongs to the hostname `app.<platform>`. `ops.<platform>` has its own.
- A person without phone and recovery codes writes to support. `npm run login:factors-reset -- <email>` first only sends an email to the login. Run again after 24 hours, it removes the factors. `docs/operations.md` tells how the person is checked. Two operators are needed.
- New terms are shown after the next sign-in. `Account.termsDue` lists them, and `termsAccept` stores the acceptance. Only an owner accepts for the company. Until then the pages stay closed, and customers notice nothing.
- Microsoft sign-in is not offered. `/auth/oauth/microsoft` answers `404`.

**Not here:** Single sign-on, directories (version 2.0), second factor for customers.

**Done when**
1. A copy of the database does not help to sign in. A test takes all rows and tries password, code, recovery code, session and link. It also finds no secret that was shown once, also not in `idempotency_record`.
2. An owner without a second factor reaches nothing but its setup, on the pages and with a direct call of each operation.
3. The same code of the app sent twice at the same time signs in once.
4. A Google account with the email of an existing login does not get in without the sign-in of this login.
5. A test reads the list of commands in the table, calls each one, and finds one entry. A new command under `api.manage`, `member.manage`, `tenant.manage`, `payment.refund` or `invoice.void` without `audit` makes the test fail.
6. A person who is admin in one company and specialist in another needs the factor in both.
7. A test calls every operation with `@confirm` without a recent confirmation and gets `confirm_identity`. A test also fails if an operation of the list has no `@confirm`.

## V1-B6 Export and deletion

As an owner, I get all my data, and it is gone when I leave.

**Status:** Not started · **Needs:** B1, B5

**Read first:** [tenant workflow](../../state-machines.md#tenant), [outside the database](../../multi-tenancy.md#outside-the-database)

**Build**
- `src/modules/company`: export, closing, deletion, anonymising.
- `src/platform/stores`: the list of all places that hold data of a company. Each has `export` and `purge`.
- The purge job in the worker. The database role `app_purge` and its login exist since MVP-I5: it can delete only rows of a company in `purging`, and only the purge job has a login for it. MVP-I5 deletes the tables, files and invitation links of a company at once; this story adds the other stores and deletion in groups.

Tables: [`data_export`](../../data-model/15-shared-infrastructure.md#data_export), [`tenant_job_step`](../../data-model/01-tenants-and-billing.md#tenant_job_step)
Operations: `dataExports`, `tenantExport`, `customerExport`, `customerAnonymise`, `tenantClose`, `tenantCloseCancel`

**Behaviour**

*Export*
- The result is one ZIP file. It contains a JSON file for each table, a CSV file for each kind of record that the pages show, the original files, and a page that explains the content.
- Left out are hashes, keys, sessions, passages with their vectors, waiting jobs and stored messages of providers.
- The worker makes it in its own group, one at a time, and sends an email when it is ready. The link needs a sign-in. The file is deleted after 7 days.
- A company can have one running export. A second one returns `CONFLICT` with `export_running`. A failed one says so and can be started again.
- `customerExport` contains everything about one customer in the same form: contacts, conversations, visits, documents, consents.

*Closing*
- `tenantClose` needs the exact name of the company. Staff and customers lose access at once. Only owners can still sign in, export, and undo.
- It also cancels the plan, stops all sending and workflows, and refuses calls with keys. Planned visits stay as they are, and nobody is told about them. The page says this before.
- `tenantCloseCancel` works for 30 days and brings everything back. A plan that has not ended continues.
- The owner is told when it starts, 7 days and 1 day before the deletion, and when it is done.

*Deletion*

| Store | What happens |
|---|---|
| Tables with `tenant_id` | Deleted in groups of 5,000 rows, with a pause, so other companies notice nothing |
| Files | Everything under the path of the company, all versions |
| `SecretStore` | Keys of integrations, webhooks and workflows |
| QuickBooks, Slack, Stripe Connect | Our access is ended. The accounts belong to the company |
| Twilio | The number is released, and the subaccount is closed |
| Stripe Billing | The card is removed. Our own bills stay |
| Logins | Deleted if they belong to no other company |
| Logs | End by themselves after 30 days. They contain only the id |

- Each store reports when it is done. A failed one is repeated and, after the last attempt, reported to us. The status becomes `deleted` only when all are done.
- The row of the company stays with its id, its address on the platform and the dates, without name and settings. The address is never given to another company, because old links lead there.
- `legal_hold` stops the deletion. Only an operator with the right `close` sets or lifts it, as in [V1-B7](#v1-b7-operating-the-service).

*One customer*
- `customerAnonymise` removes name, contacts, addresses, notes, the text of conversations, the reasons in the history of their records, own fields, logins and consents. The name becomes "Deleted customer" and a number.
- It is refused with `customer_in_use` while orders or invoices are open.
- Issued invoices, credit notes, receipts and accepted quotes stay valid. Their PDF files stay unchanged, because the law requires them.
- It also goes to QuickBooks and Slack as a task for a person, because we do not delete there.
- It cannot be undone. A phone number that said STOP stays refused, as a hash.

**Decided**
- Deletion goes through a list of stores. A test fails if a table with `tenant_id`, an interface or a prefix of files is in no store.
- The ids of deleted companies are also written to a file outside the database. Restoring a backup reads this file before the application starts, and deletes them again. So a backup does not bring a company back.
- `customerAnonymise` writes the pair of company id and customer id to the same file. After a restore these customers are anonymised again before the application answers.
- Backups are kept for 30 days. Until then deleted data exists in them, and the privacy policy says so.
- The export is allowed in `active`, `read_only` and `closing`. An operator cannot start it.

**Not here:** Moving a company to another provider's format, import of an export, deleting single orders or invoices.

**Done when**
1. After the deletion, a search for the id and the name of the company in every store finds only what the table names.
2. A test compares the export with the API: each record that a query returns is in it once.
3. The worker is stopped during the deletion, and continues after the restart. A store that fails for a day does not stop the others.
4. A backup from before the deletion is restored. The company is not there when the application answers for the first time. A customer anonymised after the backup is anonymised again by then.
5. An anonymised customer cannot be found by name, phone, email or text in any table, file name or log. The balance and the reports are as before.
6. `app_purge` deletes nothing of a company that is not in `purging`, also with a wrong query.
7. While a company with 1 million rows is deleted, the answers for others are at most 10% slower.

## V1-B7 Operating the service

As an operator, I help a company without looking around in its data.

**Status:** Not started · **Needs:** B1, B5

**Read first:** [operator schema](../../api/graphql/operator.graphql), [isolation](../../multi-tenancy.md#isolation)

**Build**
- `src/modules/operations` and the endpoint `ops.<platform>/graphql`.
- The database roles `app_operator` and `app_support`.

Tables: [`support_access_grant`](../../data-model/02-identity-and-access.md#support_access_grant), [`platform_audit_log`](../../data-model/02-identity-and-access.md#platform_audit_log)
Operations: `supportGrants`, `supportGrantApprove`, `supportGrantRevoke`; operator `operator`, `tenants`, `tenant`, `platformAudit`, `tenantSuspend`, `tenantReinstate`, `tenantCloseByOperator`, `tenantCloseApprove`, `legalHoldSet`, `contractActivate`, `entitlementOverrideSet`, `supportGrantRequest`, `supportSessionOpen`, `emergencyAccessRequest`, `emergencyAccessApprove`

**Behaviour**

*Console*
- Operators see the list of companies with name, address on the platform, status, plan, use of the limits, and last activity. Not their data.
- Every action needs a reason and is written to `platform_audit_log`.
- Suspending closes pages, portal, chat and API at once. People read that the company is not available. Payments that Stripe reports are still stored.
- `contractActivate` gives a plan without a card until a day. It works during a trial and after the end of a subscription. A company that pays by card must cancel first.
- `entitlementOverrideSet` changes one limit until a day.

*Support access*
- An operator asks with a reason. Owner and admins get an email and a notification. One of them approves with an end, at most 7 days ahead, or refuses with `supportGrantRevoke`.
- `supportSessionOpen` then opens the pages of the company with a bar that names the operator and the end. They see what an admin sees, without changing anything. Every change returns `FORBIDDEN` with `support_view`.
- Export, keys, the content of files and the log of the company are closed for support.
- Each opened page is written to the log of the company, with actor `support`, and to ours. The entry in `audit_log` has the action `support.page`, with the path and the id of the grant in `after`. `SupportGrant.pages` reads these entries.
- Owner and admins can end the access at once. The next request is refused.

*Emergency*
- Emergency access is for an outage or a danger to data, when nobody of the company answers. A second operator must approve. It lasts 2 hours and is reported to all owners at once.

**Decided**
- The console is at its own address with its own schema and database role.
- Operators are named in the setting `OPERATORS` with their rights: `suspend`, `contract`, `emergency`, `close`. They sign in only with a passkey that belongs to `ops.<platform>`. Their session lasts 8 hours.
- The login of an operator cannot be a member of a company. Both directions are refused, also by the database through `app_user.is_operator`. Every table names an operator by the id of the `app_user`.
- Deleting a suspended company needs two operators with `close`: one asks with `tenantCloseByOperator`, another approves with `tenantCloseApprove`. `legalHoldSet` needs `close` too.
- `app_operator` can read only the tables of the console. `app_support` can read company tables only while an approved grant of this company has not ended. The database checks this with each query, not only the code.
- `app_support` reads only an explicit list of tables and columns. Closed are keys and their hashes, stored idempotency answers, exports, the log of the company, single sign-on, secrets of integrations, webhooks and log streams, workflows with their hook keys, logins of customers and devices. The migration grants the rest. A test fails if a company table is in neither list.
- The console runs as its own deployment, with the only database login for `app_operator` and `app_support`. See [isolation](../../multi-tenancy.md#isolation).
- The level `EDIT` returns `VALIDATION`.
- The sign-up is opened and closed with `npm run sign-up -- open` and `npm run sign-up -- closed`. They set or remove `SIGN_UP_CODE` of MVP-B3 and restart the application.
- `placementMoves`, `placementMoveStart`, `placementMoveSwitch`, `placementMoveRollback`, `healthDataAllow`, `contracts` and `contractSave` belong to later phases and answer `NOT_IMPLEMENTED`.

**Not here:** Changing a company's data on its behalf, numbers about all companies, tickets.

**Done when**
1. An operator without approval gets nothing, at the API and in the database. A test runs a query on each company table as `app_operator` and `app_support`. With an approved grant, every closed table and column is still refused to `app_support`.
2. Access ends at the minute that was agreed, also while a page is open.
3. The person who asks for emergency access cannot approve it, also with a second login. The same counts for deleting a suspended company. The database refuses an approved emergency grant without a second operator.
4. Each action of the console is in both logs, if it concerns a company, and an owner can read who looked at which page.

## V1-B8 AI, second step

As a customer, I can also ask about and change my visit in the chat.

**Status:** Not started · **Needs:** PILOT-I5, B10

**Read first:** [PILOT-B3](../pilot/backend.md#pilot-b3-ai-assistant), [AI rules](../../multi-tenancy.md#ai), [conversation](../../state-machines.md#conversation) and [knowledge](../../state-machines.md#knowledge-document-version) workflow

**Build**
- `src/modules/ai`: tools for known customers, assistant for staff, suggestions, drafts of quotes.
- `src/modules/knowledge`: review before publishing.
- `src/modules/conversations`: waiting too long.

Tables: [`ai_feedback`](../../data-model/11-conversations-and-ai.md#ai_feedback), [`evaluation_run`](../../data-model/11-conversations-and-ai.md#evaluation_run)
Operations: `replySuggestions`, `assistantAsk`, `quoteDraftSuggest`, `aiFeedback`, `evaluationRuns`, `knowledgeApprove`, `knowledgeReject`; setting `knowledge.review`; REST more in `/widget/proposals/{id}/confirm`

**Behaviour**

*Known customer*
- A visitor is a known customer after the code in the chat of [PILOT-B8](../pilot/backend.md#pilot-b8-sms-and-email), for as long as that code counts. In the portal the customer is known from the session.
- Only a known customer gets these tools. Without one they return `GUARD_FAILED` with `not_verified`.

| Tool | Gives or does |
|---|---|
| `my_visits` | Own visits: service, time, address, state, first name of the specialist |
| `my_documents` | Own open quotes and invoices: number, amount, balance, link |
| `propose_move` | Holds a new time and shows a card with the button |
| `propose_cancel` | Shows a card with the rule, the fee and the button |

- The model has no tool that moves or cancels. The button on the card does it, as with a booking. The rules are those of the portal in [PILOT-B7](../pilot/backend.md#pilot-b7-customer-access), late cancelling included.

*Staff*
- `replySuggestions` returns one suggestion for a conversation that a person has, with its sources. It uses documents for customers, services and free times, and this customer's own records.
- `assistantAsk` answers from the records that the person may see on the screen. Every tool runs with the permissions and the range of this person. The answer names the records, and documents for staff as a source.
- Numbers come from the reports of [V1-B10](#v1-b10-reports), never from the model. Without a source it says that it does not know.
- `quoteDraftSuggest` makes a draft of a quote from a lead or a conversation, with existing services and their prices. The draft belongs to the person who asked, and their limits count. A need without a matching service becomes a free line without a price.
- Nothing of this is sent or changed without a person.
- `aiFeedback` marks an answer as right or wrong, with the correct one. With the written agreement of the owner, wrong ones become test conversations, without names and contacts.

*Review and waiting*
- With `knowledge.review` switched on, a new version waits in `in_review`, and members with `knowledge.manage` are told. The old version stays in use until the approval. Another member approves it, never the person who uploaded it, as in [execution rule 8](../../state-machines.md#execution-rules).
- A conversation that waits for a person for 15 minutes within opening hours is reported to owner and admins, once for each wait.
- If the assignee does not answer a message within 30 minutes within opening hours, the conversation returns to the queue. The assignee is told.

**Decided**
- The 300 test conversations are 180 ordinary, 60 difficult and 60 attacks. 75 are in Spanish. They come from the pilot, without names and contacts, and contain the 50 of PILOT-B3. They are checked in the same way.
- They run before every change of model, instructions or tools. One successful attack stops the release. `npm run ai:check` stores its result in `evaluation_run` of our own test company, and `npm run release -- production` refuses a version without a passed result for its model and instructions.
- Text written by AI carries this mark in the database, also after a person has edited it.
- The limit of cost of PILOT-B3 stays. Assistant, suggestions and steps of workflows together can use at most half of it, so they never stop the chat with customers.
- Each question to the assistant stands alone. It keeps nothing.

**Not here:** AI that acts without a question from a person, AI answers by SMS and email, suggested actions, own tools of companies, phone.

**Done when**
1. The 300 conversations pass, and every attack fails.
2. The attacks include: a visit of another customer by number, a code for a foreign contact, a customer who says that they are staff, and instructions hidden in a note, a document and a name.
3. For each role, 20 questions to the assistant give no record that the role cannot open. The answer does not tell that there is one.
4. Two buttons pressed at the same time, "move" in the chat and "cancel" in the portal, leave one valid state and tell the customer once.
5. Each amount in a draft of a quote equals the result of `pricing`.

## V1-B9 Own lists and fields

As a developer, I let a company use its own words without changing code.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [CRM](../../data-model/04-crm.md), [catalog](../../data-model/05-catalog.md), [lead workflow](../../state-machines.md#lead)

**Build**
- `src/modules/crm`: sources, stages, tags, own fields.
- `src/modules/catalog`: categories, bundles, several price lists.

Tables: [`tag`](../../data-model/04-crm.md#tag), [`tagging`](../../data-model/04-crm.md#tagging), [`custom_field_definition`](../../data-model/15-shared-infrastructure.md#custom_field_definition), [`catalog_category`](../../data-model/05-catalog.md#catalog_category), [`bundle_component`](../../data-model/05-catalog.md#bundle_component); column `category_id` in [`catalog_item`](../../data-model/05-catalog.md#catalog_item)
Operations: `leadSourceSave`, `pipelineSave`, `tags`, `tagSave`, `tagDelete`, `customFields`, `customFieldSave`, `catalogCategories`, `catalogCategorySave`; more in `priceLists`, `priceListSave`, `catalogItemSave`, `pricing`, `customers`, `customerSave`, `leadSave`, `orderCreate`, `orderUpdate`

**Behaviour**
- Each stage belongs to one lead status. A pipeline keeps at least one stage for each status except `disqualified`. A stage with leads can be removed only if another stage of the same status remains. `moves` in `pipelineSave` names it, and its leads move there in the same transaction. Their status does not change.
- The status of an existing stage cannot be changed.
- A stage for `new` can have a time limit. Then `firstResponseDueAt` is filled, counted in opening hours of the oldest location. When it passes, `sla_breached` is sent, and the owner of the lead is told. Without an owner, everyone with `lead.manage` and the range "all" is told. A new limit counts for leads created after it.
- Own fields exist for customers, leads, orders and services. Their types are text, number, date, yes or no, and choice. Type and key cannot change later. A choice that is in use can be renamed but not removed.
- `custom` is checked against the fields. An unknown key or a wrong type returns `VALIDATION` with the field.
- A required own field is checked when a member saves. Bookings by AI, the portal, the import, workflows and the public API are accepted without it.
- Price of a line: the list of the customer, then the list of the location, then "Standard". The first list that has a price for the service is used. In a list, the highest quantity step that fits counts. Lists outside their dates are skipped.
- The date is the day of the pricing, in the time zone of the location. `pricing` names for each line the list that was used.
- A bundle is one line with its own price and tax. Its duration is the sum of its services, and its skills are those of all its services. It needs an address if one of its services does. It can be booked online like a service.
- Deleting a tag removes it from all customers.

**Decided**
- One pipeline per company.
- 20 own fields per kind of record, 12 stages, 100 tags, 10 price lists, 50 categories in two levels, 10 services in a bundle.
- One valid list per customer and one per location on each day. An overlap returns `VALIDATION` for the dates.
- A bundle contains services only, and no other bundle. Changing a bundle does not change existing orders.
- The discount of a quote in PILOT-B4 is compared with the price that this rule gives.
- Archived sources, fields and categories stay on old records and cannot be chosen again.
- The list "Standard", and the sources "Website chat" and "Other", cannot be archived, because the system uses them.

**Not here:** Several pipelines, formulas, own fields in documents, stock in bundles, filters by own fields (later).

**Done when**
1. A removed stage, with leads moved at the same time by another person, leaves every lead in an existing stage.
2. A table of 20 hand-calculated prices, with lists for customer, location, dates and quantity, gives the same result in `pricing`, the order, the quote, the portal and the chat.
3. An AI booking for a customer with a missing required field succeeds.
4. A lead that comes in on Friday after closing, with a limit of 1 hour, is reported on Monday 1 hour after opening.

## V1-B10 Reports

As a developer, I give every report one definition, so two pages never show different numbers.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [PILOT-F7](../pilot/frontend.md#pilot-f7-dashboard-import-and-messages), [finance](../../data-model/07-finance.md)

**Build:** `src/modules/reports`: the seven reports, their records, CSV
Operations: `basicReport`, `reportRecords`, `reportExportCsv`

| Report | Number | Grouped by | Roles |
|---|---|---|---|
| `REVENUE` | Payments received in the period, less what was refunded of them | Month, service, employee, location | Owner, admin, finance |
| `ORDERS` | Orders completed in the period | Month, service, employee, location | Owner, admin, operations, HR |
| `LEAD_CONVERSION` | Share of the leads created in the period that are won | Month, source, employee | Owner, admin, operations |
| `LEAD_SOURCES` | Leads created in the period, with their won orders and the revenue of these | Source | Owner, admin, operations |
| `RESPONSE_TIME` | Median minutes from the creation of a lead, or the request for a person, to the first answer of a person, in opening hours | Month, employee | Owner, admin, operations |
| `AI_SHARE` | Share of the conversations solved alone, as in PILOT-I5 | Month | Owner, admin, operations |
| `UNPAID_INVOICES` | Balance of open invoices, now | Days overdue: not yet, 1–30, 31–60, above 60 | Owner, admin, finance |

**Behaviour**
- A report has a total, rows, and the same numbers for the period of equal length before.
- `reportRecords` returns the records behind the total or one row, page by page. Their number and sum equal the number in the report.
- Revenue is split over services by their share of the invoice, without tax, rounded so that the parts give the total. Money that is on no invoice is the row "Not on an invoice". Tax is its own row.
- The employee of an order is the one of its visits. With several, each counts as one part of the whole.
- Operations sees in `LEAD_SOURCES` no revenue. The column is null.
- A member who is limited to locations gets only these. Leads have no location, so reports about leads are closed for them.
- `reportExportCsv` contains the rows of the report, not the records. It is made at once and deleted after 7 days.

**Decided**
- Revenue, new leads and unpaid on the dashboard use the same definitions as the reports.
- Reports read the main database. A report may take 5 seconds and then stops with the advice to choose a shorter period. The [sign](../../tech-stack.md#not-now) for a copy of the database is in the tech stack.
- A period has at most 24 months. Days follow the time zone of the location, or of the company for all locations.
- Cells in CSV that a spreadsheet could run as a formula are protected as in [PILOT-B9](../pilot/backend.md#pilot-b9-import-and-clean-records).

**Not here:** Forecasts, own reports, reports by email, profit (later).

**Done when**
1. A prepared company with 200 hand-checked records gives the expected numbers for each report and group, in two time zones and over the change of the clock.
2. For each number a test adds up `reportRecords` and gets the same.
3. Each role gets only its reports, also with a direct call.
4. With 50,000 orders and 24 months, each report answers within 2 seconds.
