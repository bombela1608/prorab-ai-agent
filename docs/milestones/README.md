# Milestones

The place to start work. It tells what exists, what comes next, and what is already decided.

Phases and the reasons for them are in the [roadmap](../roadmap.md). Questions without an answer are in [open questions](../OPEN_QUESTIONS.md).

## State

| Phase | State | Specs |
|---|---|---|
| **MVP** | Specified in detail. Not started | [frontend](mvp/frontend.md), [backend](mvp/backend.md), [integration](mvp/integration.md) |
| **Pilot** | Specified in detail. Starts after MVP-I5 | [frontend](pilot/frontend.md), [backend](pilot/backend.md), [integration](pilot/integration.md) |
| **v1.0** | Behaviour specified. Details are added before the phase starts | [frontend](v1.0/frontend.md), [backend](v1.0/backend.md), [integration](v1.0/integration.md) |

The repository contains an early prototype in `src/` and `prisma/`. It is not the base of the product. MVP-B1 removes it.

## Order of the MVP

A story can start when the stories in "Needs" are done. Stories in the same step can be built in parallel.

| Step | Backend | Frontend | Integration | Status |
|---|---|---|---|---|
| 1 | [B1 Project base](mvp/backend.md#mvp-b1-project-base) | | | Not started |
| 2 | [B2 Companies are separate](mvp/backend.md#mvp-b2-companies-are-separate) | [F1 Application shell](mvp/frontend.md#mvp-f1-application-shell) | [I1 One contract](mvp/integration.md#mvp-i1-one-contract) | Not started |
| 3 | [B5 Status changes](mvp/backend.md#mvp-b5-status-changes) | [F2 Sign-up](mvp/frontend.md#mvp-f2-sign-up-and-sign-in), [F3 Setup](mvp/frontend.md#mvp-f3-company-setup) | | Not started |
| 4 | [B3 Sign-up](mvp/backend.md#mvp-b3-sign-up-and-sign-in), then [B4 Permissions](mvp/backend.md#mvp-b4-invitations-and-permissions) | [F4 Team](mvp/frontend.md#mvp-f4-team-and-roles), [F5 Leads](mvp/frontend.md#mvp-f5-leads) | | Not started |
| 5 | [B6 Leads, customers, orders](mvp/backend.md#mvp-b6-leads-customers-services-orders) | [F6 Customers, orders](mvp/frontend.md#mvp-f6-customers-and-orders), [F7 Calendar](mvp/frontend.md#mvp-f7-calendar) | | Not started |
| 6 | [B7 Booking](mvp/backend.md#mvp-b7-free-times-and-booking), then [B8 Invoices](mvp/backend.md#mvp-b8-invoices-and-recorded-payments) | [F8 Specialist](mvp/frontend.md#mvp-f8-specialist-page), [F9 Invoices](mvp/frontend.md#mvp-f9-invoices-and-payments) | [I2 Working team](mvp/integration.md#mvp-i2-from-sign-up-to-a-working-team), then [I3 A visit](mvp/integration.md#mvp-i3-a-visit-office-and-phone) | Not started |
| 7 | | | [I4 Paid invoice](mvp/integration.md#mvp-i4-from-request-to-paid-invoice), then [I5 Online](mvp/integration.md#mvp-i5-going-online) | Not started |

When you finish a story, set its **Status** to `Done` with the date, and change this table.

## Order of the pilot

It is read in the same way. The items [needed from the owner](pilot/integration.md) with a long wait are asked for in step 1.

| Step | Backend | Frontend | Integration | Status |
|---|---|---|---|---|
| 1 | [B1 Conversations](pilot/backend.md#pilot-b1-conversations), [B2 Knowledge](pilot/backend.md#pilot-b2-knowledge), [B10 Tasks, notifications](pilot/backend.md#pilot-b10-tasks-notifications-and-search) | [F1 Chat](pilot/frontend.md#pilot-f1-chat-widget), [F2 Inbox](pilot/frontend.md#pilot-f2-inbox), [F3 AI settings](pilot/frontend.md#pilot-f3-ai-settings-and-knowledge), [F9 Tasks, search](pilot/frontend.md#pilot-f9-tasks-notifications-and-search) | [I4 Safe changes](pilot/integration.md#pilot-i4-safe-changes) | Not started |
| 2 | [B3 AI](pilot/backend.md#pilot-b3-ai-assistant), [B4 Quotes](pilot/backend.md#pilot-b4-quotes), [B9 Import](pilot/backend.md#pilot-b9-import-and-clean-records) | [F4 Quotes](pilot/frontend.md#pilot-f4-quotes), [F7 Dashboard, import](pilot/frontend.md#pilot-f7-dashboard-import-and-messages) | | Not started |
| 3 | [B5 Card payments](pilot/backend.md#pilot-b5-card-payments), [B6 Scheduling](pilot/backend.md#pilot-b6-scheduling-in-real-life) | [F5 Payments](pilot/frontend.md#pilot-f5-online-payments), [F8 Planning](pilot/frontend.md#pilot-f8-planning-in-the-office) | [I1 Chat booking](pilot/integration.md#pilot-i1-a-visit-through-the-chat) | Not started |
| 4 | [B7 Customer access](pilot/backend.md#pilot-b7-customer-access), then [B8 SMS and email](pilot/backend.md#pilot-b8-sms-and-email) | [F6 Portal](pilot/frontend.md#pilot-f6-customer-portal) | [I2 Quote to payment](pilot/integration.md#pilot-i2-from-quote-to-card-payment) | Not started |
| 5 | | | [I3 Customer side](pilot/integration.md#pilot-i3-customer-side), then [I5 First companies](pilot/integration.md#pilot-i5-first-companies) | Not started |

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

**Structure**
- One Next.js application and one worker in one repository, as in [code structure](../tech-stack.md#code-structure). There are no separate services.
- Staff pages are at `/t/{slug}/...`, pages for sign-in and companies at `/account/...`. Their GraphQL endpoints are `/t/{slug}/graphql` and `/account/graphql`. Sign-in is REST at `/auth/...`.
- Every outside part, such as files, email, events, AI and payments, is behind an [interface](../architecture.md#interfaces). Modules do not import SDKs of outside services.
- The API is the one in [docs/api](../api/README.md). If a story needs something that is missing there, change the schema file in the same pull request.
- `01-mvp.graphql` already contains some operations that wait for the pilot: `notifications`, `notificationRead`, `orderHold`, `orderRelease`, `orderRework`, `paymentCancel`.
- In the same way, `02-pilot.graphql` contains operations and fields that wait for later phases and answer `NOT_IMPLEMENTED`: `knowledgeApprove`, `knowledgeReject`, `replySuggestions`, `assistantAsk`, `evaluationRuns`, `aiFeedback`, `leadSourceSave`, `pipelineSave`, `tags`, `tagSave`, `customFields`, `customFieldSave`, `catalogCategories`, `catalogCategorySave`, `Customer.tags`, `tagIds`, `CatalogItem.category`, `CatalogItem.components` and their inputs (v1.0), `approvalDecide`, `Appointment.timeEntries` (later).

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
| Unconfirmed order | Cancelled after 48 hours |
| Step reported late | Up to 24 hours ago, up to 5 minutes ahead |
| Start of a new visit | Not more than 15 minutes ago |
| Free times in one answer | 50 |
| Wrong sign-ins | 5 per email and 50 per IP in 15 minutes |
| Emails with links | 3 per address in an hour |
| Sign-ups | 20 per IP in an hour |
| Invoice due | 14 days after issue, at the end of the day |
| File | Up to 25 MB; PDF, JPEG, PNG, HEIC |
| Upload without attachment | Deleted after 24 hours |
| Download link | 5 minutes |
| Texts | Name 200 characters, note and reason 2,000, need 2,000 |
| Page of a list | 50 rows |

| Value of the pilot | Setting |
|---|---|
| Session of a visitor | 30 days |
| Session of a customer | 90 days |
| Link and code for sign-in of a customer | 15 minutes, 5 attempts |
| Message in the chat | 2,000 characters, 10 a minute |
| New chat sessions | 30 per IP in an hour |
| Public operations of the portal | 60 per IP in a minute |
| Conversation without an answer | Resolved after 30 minutes, closed after 72 hours |
| Answer of AI | 6 steps, 30 seconds, 10 seconds for the first model |
| Cost of AI | 1 US dollar a day per company |
| Times held by visitors | 1 per conversation, 5 per company |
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

Added in the pilot:

| Command | Does | Story |
|---|---|---|
| `npm run ai:check -- --model <provider>:<model>` | Runs the 50 conversations and prints result, cost and time | PILOT-B3 |
| `npm run release -- staging` or `production` | Releases one version | PILOT-I4 |
| `npm run pilot:report -- <slug>` | Numbers of one company | PILOT-I5 |
| `npm run pilot:sample -- <slug>` | 50 random answers of AI for the check by hand | PILOT-I5 |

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

## When to ask the owner

Ask before you:

- drop, weaken or postpone something under **Behaviour** or **Decided**
- add a paid service or a new outside provider
- change a price, a limit or a text with legal meaning
- delete data that cannot be made again

For everything else choose the simplest solution that fits the rules, and name your choice in the pull request.
