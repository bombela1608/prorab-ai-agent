# Milestones

The place to start work. It tells what exists, what comes next, and what is already decided.

Phases and the reasons for them are in the [roadmap](../roadmap.md). Questions without an answer are in [open questions](../OPEN_QUESTIONS.md).

## State

| Phase | State | Specs |
|---|---|---|
| **MVP** | Specified in detail. Online since 2026-12-18; development closed on 2026-12-23. MVP-I5 items 1 and 4 stay with the owner | [frontend](mvp/frontend.md), [backend](mvp/backend.md), [integration](mvp/integration.md) |
| **Pilot** | Specified in detail. Started on 2026-12-20; development closed on 2026-12-23 by the owner's order: work in flight was finished and released, nothing new started. Partly built, see the table below | [frontend](pilot/frontend.md), [backend](pilot/backend.md), [integration](pilot/integration.md) |
| **v1.0** | Specified in detail. Not started; on hold since development closed on 2026-12-23 | [frontend](v1.0/frontend.md), [backend](v1.0/backend.md), [integration](v1.0/integration.md) |

**Development closed on 2026-12-23** (owner's order). The work that was in flight was finished, merged and released; no new work started. What is live, what is on hold and what needs the owner is in the [handoff](../handoff.md#end-of-development-2026-12-23). A story's **Status** says what it has on `main` at the close.

The early prototype is kept under the Git tag `prototype`. MVP-B1 removed it from `src/` and `prisma/`.

## Order of the MVP

A story can start when the stories in "Needs" are done. Stories in the same step can be built in parallel.

| Step | Backend | Frontend | Integration | Status |
|---|---|---|---|---|
| 1 | [B1 Project base](mvp/backend.md#mvp-b1-project-base) | | | Done 2026-12-16 |
| 2 | [B2 Companies are separate](mvp/backend.md#mvp-b2-companies-are-separate) | [F1 Application shell](mvp/frontend.md#mvp-f1-application-shell) | [I1 One contract](mvp/integration.md#mvp-i1-one-contract) | Done 2026-12-16 |
| 3 | [B5 Status changes](mvp/backend.md#mvp-b5-status-changes) | [F2 Sign-up](mvp/frontend.md#mvp-f2-sign-up-and-sign-in), [F3 Setup](mvp/frontend.md#mvp-f3-company-setup) | | B5, F2 done 2026-12-17. F3 in progress: built, hand test open |
| 4 | [B3 Sign-up](mvp/backend.md#mvp-b3-sign-up-and-sign-in), then [B4 Permissions](mvp/backend.md#mvp-b4-invitations-and-permissions) | [F4 Team](mvp/frontend.md#mvp-f4-team-and-roles), [F5 Leads](mvp/frontend.md#mvp-f5-leads) | | Done 2026-12-17 |
| 5 | [B6 Leads, customers, orders](mvp/backend.md#mvp-b6-leads-customers-services-orders) | [F6 Customers, orders](mvp/frontend.md#mvp-f6-customers-and-orders), [F7 Calendar](mvp/frontend.md#mvp-f7-calendar) | | B6 done 2026-12-17. F6 built, hand test open. F7 done 2026-12-17 |
| 6 | [B7 Booking](mvp/backend.md#mvp-b7-free-times-and-booking), then [B8 Invoices](mvp/backend.md#mvp-b8-invoices-and-recorded-payments) | [F8 Specialist](mvp/frontend.md#mvp-f8-specialist-page), [F9 Invoices](mvp/frontend.md#mvp-f9-invoices-and-payments) | [I2 Working team](mvp/integration.md#mvp-i2-from-sign-up-to-a-working-team), then [I3 A visit](mvp/integration.md#mvp-i3-a-visit-office-and-phone) | Done 2026-12-17 |
| 7 | | | [I4 Paid invoice](mvp/integration.md#mvp-i4-from-request-to-paid-invoice), then [I5 Online](mvp/integration.md#mvp-i5-going-online) | I4 done 2026-12-17. I5 in progress: online since 2026-12-18; checks 2, 3, 5 done 2026-12-19; 1 (colleague invite) with the owner; 4 waits for SES production access |

When you finish a story, set its **Status** to `Done` with the date, and change this table.

## Order of the pilot

It is read in the same way. The items [needed from the owner](pilot/integration.md) with a long wait are asked for in step 1.

| Step | Backend | Frontend | Integration | Status |
|---|---|---|---|---|
| 1 | [B1 Conversations](pilot/backend.md#pilot-b1-conversations), [B2 Knowledge](pilot/backend.md#pilot-b2-knowledge), [B10 Tasks, notifications](pilot/backend.md#pilot-b10-tasks-notifications-and-search) | [F1 Chat](pilot/frontend.md#pilot-f1-chat-widget), [F2 Inbox](pilot/frontend.md#pilot-f2-inbox), [F3 AI settings](pilot/frontend.md#pilot-f3-ai-settings-and-knowledge), [F9 Tasks, search](pilot/frontend.md#pilot-f9-tasks-notifications-and-search) | [I4 Safe changes](pilot/integration.md#pilot-i4-safe-changes) | Closed 2026-12-23, partly built: see each story |
| 2 | [B3 AI](pilot/backend.md#pilot-b3-ai-assistant), [B4 Quotes](pilot/backend.md#pilot-b4-quotes), [B9 Import](pilot/backend.md#pilot-b9-import-and-clean-records) | [F4 Quotes](pilot/frontend.md#pilot-f4-quotes), [F7 Dashboard, import](pilot/frontend.md#pilot-f7-dashboard-import-and-messages), [F10 Demo](pilot/frontend.md#pilot-f10-demo) | | Closed 2026-12-23, partly built: see each story |
| 3 | [B5 Card payments](pilot/backend.md#pilot-b5-card-payments), [B6 Scheduling](pilot/backend.md#pilot-b6-scheduling-in-real-life) | [F5 Payments](pilot/frontend.md#pilot-f5-online-payments), [F8 Planning](pilot/frontend.md#pilot-f8-planning-in-the-office) | [I1 Chat booking](pilot/integration.md#pilot-i1-a-visit-through-the-chat) | Closed 2026-12-23, partly built: see each story |
| 4 | [B7 Customer access](pilot/backend.md#pilot-b7-customer-access), then [B8 SMS and email](pilot/backend.md#pilot-b8-sms-and-email) | [F6 Portal](pilot/frontend.md#pilot-f6-customer-portal) | [I2 Quote to payment](pilot/integration.md#pilot-i2-from-quote-to-card-payment) | Closed 2026-12-23, partly built; F6 not built (#672 closed as new work) |
| 5 | [B11 Demo](pilot/backend.md#pilot-b11-public-demo) | [F11 Tour](pilot/frontend.md#pilot-f11-guided-tour) | [I3 Customer side](pilot/integration.md#pilot-i3-customer-side), then [I5 First companies](pilot/integration.md#pilot-i5-first-companies) | Closed 2026-12-23. B11 and F11 online in the demo; I3 partly built; I5: the report, the AI sample and docs/pilot.md are built (#463), the companies wait for the owner |
| 6 | | | [I6 Demo online](pilot/integration.md#pilot-i6-demo-online) | Closed 2026-12-23: the demo is online; staging (I4) and its checks are on hold |

## Order of v1.0

It is read in the same way. The items [needed from the owner](v1.0/integration.md) with a long wait are asked for in step 1.

| Step | Backend | Frontend | Integration | Status |
|---|---|---|---|---|
| 1 | [B1 Plans](v1.0/backend.md#v1-b1-plans-trial-limits), [B5 Second factor](v1.0/backend.md#v1-b5-second-factor-and-access-log), [B9 Own lists](v1.0/backend.md#v1-b9-own-lists-and-fields), [B10 Reports](v1.0/backend.md#v1-b10-reports) | [F1 Plans](v1.0/frontend.md#v1-f1-plans-and-billing), [F4 Reports](v1.0/frontend.md#v1-f4-reports), [F5 Security](v1.0/frontend.md#v1-f5-security-and-own-data), [F7 AI](v1.0/frontend.md#v1-f7-ai-for-customers-and-staff), [F8 Own lists](v1.0/frontend.md#v1-f8-own-lists-and-fields) | | Not started, on hold |
| 2 | [B2 Automation](v1.0/backend.md#v1-b2-automation), [B6 Export, deletion](v1.0/backend.md#v1-b6-export-and-deletion), [B7 Operating](v1.0/backend.md#v1-b7-operating-the-service), [B8 AI](v1.0/backend.md#v1-b8-ai-second-step) | [F2 Automation](v1.0/frontend.md#v1-f2-automation), [F6 Help](v1.0/frontend.md#v1-f6-help-without-us), [F10 Support, console](v1.0/frontend.md#v1-f10-support-access-and-console) | | Not started, on hold |
| 3 | [B3 QuickBooks, Slack](v1.0/backend.md#v1-b3-quickbooks-and-slack), [B4 Public API](v1.0/backend.md#v1-b4-public-api) | [F3 Integrations](v1.0/frontend.md#v1-f3-integrations), [F9 Keys, webhooks](v1.0/frontend.md#v1-f9-keys-and-webhooks) | [I1 Buying](v1.0/integration.md#v1-i1-from-visitor-to-paying-company) | Not started, on hold |
| 4 | | | [I2 Automation](v1.0/integration.md#v1-i2-automation-and-integrations-from-end-to-end), then [I3 Leaving](v1.0/integration.md#v1-i3-leaving) | Not started |
| 5 | | | [I4 Ready](v1.0/integration.md#v1-i4-ready-for-strangers), then [I5 Launch](v1.0/integration.md#v1-i5-launch) | Not started |

## A story

| Part | Meaning |
|---|---|
| **Status** | `Not started`, `In progress` or `Done <date>` |
| **Needs** | Stories that must be done first. A short id such as `B1` means a story of the same phase |
| **Read first** | What to read before starting |
| **Build** | Where the code goes, which tables and operations belong to the story |
| **Behaviour** | What the system does. Binding |
| **Decided** | Questions that are already answered. Do not reopen them without the owner |
| **Not here** | What belongs to a later story |
| **Done when** | Checks that prove it. Each one becomes an automatic test, unless it says otherwise |

## Decided for all stories

**Product**
- The product is in English and uses US dollars as the suggested currency. All texts are in message files. In the pilot, everything that customers see is also in Spanish.
- Phone numbers without a country code are read as numbers of the company's country.
- Nobody is limited or billed before v1.0.
- Assumptions that wait for an answer are in [open questions](../OPEN_QUESTIONS.md). Build what the assumption says.

**Structure**
- One Next.js application and one worker in one repository, as in [code structure](../tech-stack.md#code-structure). There are no separate services.
- Staff pages are at `/t/{slug}/...`, pages for sign-in and companies at `/account/...`. Their GraphQL endpoints are `/t/{slug}/graphql` and `/account/graphql`. Sign-in is REST at `/auth/...`.
- Every outside part, such as files, email, events, AI and payments, is behind an [interface](../architecture.md#interfaces). Modules do not import SDKs of outside services.
- The API is the one in [docs/api](../api/README.md). If a story needs something that is missing there, change the schema file in the same pull request.
- `01-mvp.graphql` already contains some operations that wait for the pilot: `notifications`, `notificationRead`, `orderHold`, `orderRelease`, `orderRework`, `paymentCancel`.
- In the same way, `02-pilot.graphql` contains operations and fields that wait for later phases and answer `NOT_IMPLEMENTED`: `approvalDecide`, `knowledgeApprove`, `knowledgeReject`, `replySuggestions`, `assistantAsk`, `evaluationRuns`, `aiFeedback`, `leadSourceSave`, `pipelineSave`, `tags`, `tagSave`, `customFields`, `customFieldSave`, `catalogCategories`, `catalogCategorySave`, `Customer.tags`, `tagIds`, `CatalogItem.category`, `CatalogItem.components` and their inputs (v1.0), `Appointment.timeEntries` (later).

**Database**
- A story creates only the tables that it lists. Names, types and rules come from the [data model](../data-model.md).
- If a column points to a table that does not exist yet, leave the column out. The story that creates the other table adds it.
- Migrations are SQL files made by Prisma and completed by hand where Prisma cannot express the rule: row-level security, checks, exclusion constraints.
- Ids are UUID version 7, made by the application. Money is an integer in cents, always in the currency of the company. Times are stored in UTC.

**Values**

| Value | Setting |
|---|---|
| Session | Ends after 12 hours without use, or after 30 days |
| Verification link, reset link, invitation | 24 hours, 1 hour, 7 days |
| Password | 12 to 128 characters |
| Hold of a time | 10 minutes |
| Step of free times | 15 minutes |
| Unconfirmed order of a customer | Cancelled after 48 hours; one a member enters does not expire (#237) |
| Step reported late | Up to 24 hours ago, up to 5 minutes ahead |
| Start of a new visit | Not more than 15 minutes ago |
| Free times in one answer | 50 |
| Wrong sign-ins | 5 per email and IP, 50 per email, 50 per IP in 15 minutes |
| Wrong current passwords | 5 per login in 15 minutes |
| Emails with links and "already registered" | 3 per address in an hour |
| Email changes | 5 per login in an hour |
| Attempts to create a company | 10 per login in an hour |
| Sign-ups | 20 per IP in an hour |
| Requests for a reset link or a new verification link | 20 per IP in an hour each |
| Invoice due | 14 days after issue, at the end of the day |
| File | Up to 25 MB; PDF, JPEG, PNG, HEIC |
| Upload without attachment | Deleted after 24 hours |
| Download link | 5 minutes |
| Texts | Name 200 characters, note and reason 2,000, need 2,000 |
| Page of a list | 50 rows |
| Period of a list without pages: free times, time off, shifts, occupancy | At most 62 days, else `VALIDATION` |

| Value of the pilot | Setting |
|---|---|
| Session of a visitor | 30 days |
| Session of a customer | 90 days, or 30 days without use |
| Link and code for sign-in of a customer | 15 minutes, 5 attempts |
| Signed link of a quote, invoice or visit | Quote until `valid_until`; visit until its end; invoice 1 year, and 90 days after it is paid or voided |
| Message in the chat | 2,000 characters, 10 a minute, 60 an hour |
| New chat sessions | 30 per IP in an hour; 300 per company in an hour. Proof of work above 10 per IP or half of the company limit |
| Visitor messages of a company | 1,000 an hour |
| Public operations of the portal | 60 per IP in a minute; each root field of a request counts, aliases too. A request has at most 8 levels and 150 fields |
| Conversation without an answer | Resolved after 30 minutes, closed after 72 hours |
| Answer of AI | 6 steps, 30 seconds, 10 seconds for the first model |
| Cost of AI | 1 US dollar a day per company |
| Times held by visitors | 1 per conversation, 5 per company |
| Code in the chat | 15 minutes, 5 attempts; 3 an hour per conversation and per contact, 10 per IP, 100 per company |
| Known customer in the chat | 30 minutes without use |
| Online booking | 2 hours to 60 days ahead |
| Document for AI | 25 MB, 1,000 passages; 20,000 passages per company |
| Import | 5 MB, 10,000 rows |
| Logo | 1 MB; PNG, JPEG |
| Quote | Valid for 30 days |
| Discount of operations | Up to 10% and 10,000 in total |
| Payment page | 30 minutes |
| Late cancelling | Less than 24 hours before the visit |
| Travel | 35 km per hour, at least 10 minutes; 30 minutes if a position is unknown |
| Quiet hours | 21:00 to 08:00 |
| Reminder of a visit | 24 and 2 hours before |
| Reminder of an invoice | 3 days before the due date, on it, and 3, 7 and 14 days after |
| Stored messages of providers | 30 days |
| Notifications | 90 days |
| Demo session | 4 hours; 20 per IP in an hour; 120 requests a minute |
| New copy of the demo | Every night at 03:00 in the time zone of the demo company. Old copies are deleted at 04:00 |

| Value of v1.0 | Setting |
|---|---|
| Trial | 14 days |
| Failed payment of a plan | 14 days to repair it |
| Read-only | 90 days, then the company closes |
| Closing | 30 days to undo it |
| Notice of a limit | At 80% and 100% |
| Confirmation of identity | Counts for 10 minutes |
| Recovery codes | 10, each works once |
| Codes of the authenticator app | 5 wrong ones end the attempt, 10 in an hour lock it for an hour |
| Session of an operator | 8 hours |
| Support access | Up to 7 days; in an emergency 2 hours |
| Workflow | 100 steps, 5 that start each other, 90 days for a run |
| Workflows of a company | 50, with 2,000 runs a day |
| Messages of workflows | 3 a day per customer |
| Call to another system | 10 seconds, 1 MB |
| Calls with a key | 10 a second per key, 20 per company |
| Keys and webhook addresses | 20 and 10 per company |
| Webhook | 6 attempts, switched off after 3 days without success |
| Events for catching up | 30 days |
| Waiting conversation | Reported after 15 minutes of opening hours |
| Silent assignee | 30 minutes of opening hours |
| Own lists | 20 fields per kind, 12 stages, 100 tags, 10 price lists, 50 categories |
| Report | Up to 24 months, 5 seconds |
| Export | Deleted after 7 days |
| Backups | 30 days |

Files for documents can also be DOCX, TXT and MD, and for the import CSV.

## Commands

MVP-B1 creates them. Later stories use them.

| Command | Does |
|---|---|
| `npm run dev` | Starts the [local stack](../architecture.md#local-stack), the application and the worker |
| `npm run db:reset` | Creates the database again and loads the example data |
| `npm run check` | Types, lint, schema and migration checks |
| `npm test` | Unit and database tests. Accepts a path |
| `npm run e2e` | Tests in the browser. Accepts a path |
| `npm run storybook` | Shows the components |
| `npm run test:stories` | Checks every story in the browser with axe |
| `npm run events:retry -- <id>` | Starts a failed event again |
| `npm run company:change -- <slug> --reason <text>` | Changes the name, country or currency of a company on request. See [operations](../operations.md#changing-a-company) |
| `npm run company:close -- <slug> --reason <text>` | Starts the deletion of a company on request, or cancels it with `--cancel`. See [operations](../operations.md#deleting-a-company) |
| `npm run company:purge -- <slug> --reason <text>` | Deletes a company 30 days after `company:close` |

Added in the pilot:

| Command | Does | Story |
|---|---|---|
| `npm run ai:check -- --model <provider>:<model>` | Runs the 50 conversations and prints result, cost and time | PILOT-B3 |
| `npm run release -- staging` or `production` | Releases one version | PILOT-I4 |
| `npm run pilot:report -- <slug>` | Numbers of one company | PILOT-I5 |
| `npm run pilot:sample -- <slug>` | 50 random answers of AI for the check by hand | PILOT-I5 |
| `npm run demo:build` | Builds a new copy of the demo company and switches to it | PILOT-B11 |
| `npm run demo:purge` | Deletes the old copies of the demo company, with the database login of the purge job | PILOT-B11 |

Added in v1.0:

| Command | Does | Story |
|---|---|---|
| `npm run login:factors-reset -- <email>` | Removes the second factors of a login, in two runs 24 hours apart | V1-B5 |
| `npm run sign-up -- open` or `closed` | Opens or closes the sign-up | V1-B7 |
| `npm run load` | Runs the load test on staging | V1-I4 |
| `npm run launch:report` | Sign-ups, plans and problems of a period | V1-I5 |

From V1-B8 on, `npm run ai:check` runs 300 conversations and stores its result.

**Example data:** two companies, `alpha` and `beta`, each with one person for each role. Emails are `<role>@<company>.test`, such as `owner@alpha.test`. `specialist@alpha.test` also belongs to `beta`, as operations. The password is the same for all and is in the seed script.

## Terms

| Term | Meaning | Name in code |
|---|---|---|
| Company | A customer of ours, with its own data | `tenant` |
| Customer | A person or firm that the company serves | `customer` |
| Login | An email and password of a staff member, for all their companies | `app_user` |
| Member | A login inside one company, with a role | `membership` |
| Employee | A person who does work, with or without a login | `employee` |
| Specialist | The role of an employee who visits customers | role `specialist` |
| Lead | A request that is not agreed yet | `lead` |
| Order | Agreed work for a customer | `sales_order` |
| Visit | Work at a set time by set people | `appointment` |
| Hold | A time kept free while it is being agreed | `appointment` in `held` |
| Address on the platform | The part of the link that names the company | `slug` |
| Return visit | A visit that finishes work a first visit could not | `appointment` with `follow_up_of_id` |
| Open visit | A visit that is not finished, cancelled or ended in another way | `held` to `in_progress` |
| Taken back | A recorded payment that is not valid | `payment_returned` |
| Transition | An allowed change of a status | `transition()` |
| Conversation | All messages with one visitor or customer about one matter | `conversation` |
| Visitor | A person in the chat who is not known yet | `visitor` |
| Passage | A part of a document that AI can quote | `knowledge_chunk` |
| Handover | AI gives a conversation to a person | `handoff` |
| Card in the chat | A prepared booking with a button | message of the kind `proposal` |
| Assignee | The member who answers a conversation | `assignee_membership_id` |
| Portal | Pages of one company for its customers | `portal` |
| Signed link | A link that opens one record without sign-in | `src/platform/links` |
| Deposit | An invoice before the work, subtracted from the final one | `invoice` of the kind `deposit` |
| Credit | Money of a customer that is on no invoice and no order | `Customer.credit` |
| Put on hold | An agreed order that waits. Not the same as a held time | `sales_order` in `on_hold` |
| Rework | A completed order is opened again | `rework_opened` |
| Command | The only way to change data | `defineCommand()` |
| Plan | What a company buys from us | `plan` |
| Bill | What a company pays to us. Not an invoice, which a company sends to its customers | Stripe Billing |
| Feature | Something that a plan allows or limits | `can()`, `remaining()` |
| Request | A lead, or an order without a lead. Counted for the plan | `requests` |
| Read-only | A company without a paid plan. Everything can be read | `tenant` in `read_only` |
| Workflow | Steps that a company defines and that run by themselves | `workflow` |
| Run | One execution of a workflow | `workflow_run` |
| Waits for a person | A record that could not be sent to another system | `sync_item` in `blocked` |
| Operator | One of us, in the console | `OPERATORS` |
| Support access | Looking into a company, with the approval of its owner or admin | `support_access_grant` |
| Own field | A field that a company defines | `custom_field_definition` |
| Demo company | A company with invented data that anyone can look at and nobody can change | `tenant` with `is_demo` |
| Tour | Steps that lead a visitor of the demo through its pages | `Tour` |

## When to ask the owner

Ask before you:

- drop, weaken or postpone something under **Behaviour** or **Decided**
- add a paid service or a new outside provider
- change a price, a limit or a text with legal meaning
- delete data that cannot be made again

For everything else choose the simplest solution that fits the rules, and name your choice in the pull request.
