# v1.0: Backend

Workflows added here: subscription, workflow run, integration connection for all providers, and the full tenant life. See [state machines](../../state-machines.md#phases).

Start with the [milestones page](../README.md): decisions for all stories, commands, terms. Where the code goes and which tables a story creates is added before this phase starts, with what we learned until then.

## V1-B1 Plans, trial, limits

As a developer, I ask whether a company may use a feature, never which plan it has.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Trial of 14 days with everything in Professional, without a card.
- Failed payment: 14 days to fix it, then read-only.
- Limits come from [plans and limits](../../multi-tenancy.md#plans-and-limits).
- At the request limit customers are still served and nothing is lost. The owner is told.
- Returning after the end opens all data again.

**Decided**
- Our billing uses our own Stripe account, separate from those of the companies.
- Our database decides about access. Stripe only reports facts.
- The code asks `can(feature)` and `remaining(feature)`.

**Not here:** Enterprise plan sold online.

**Done when** every transition of the subscription is tested with simulated time.

**References:** [subscription workflow](../../state-machines.md#subscription), [`plan_entitlement`](../../data-model/01-tenants-and-billing.md#plan_entitlement), [`usage_counter`](../../data-model/01-tenants-and-billing.md#usage_counter)

## V1-B2 Automation

As a developer, I run steps defined by the company safely.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Triggers: any event, a schedule, an incoming call from another system. Steps: condition, wait, AI, action, approval.
- A run continues after a restart and never repeats a finished step.
- A run may do only what its author may do.
- Workflows that start each other without end are stopped and reported.

**Decided**
- Conditions are CEL expressions. They cannot run code.
- At most 100 steps per run, and 5 workflows that start each other.
- Calls to other systems go through one place that refuses internal addresses.

**Not here:** Code written by companies.

**Done when** the worker is stopped in the middle of 100 runs, and no step happens twice.

**References:** [workflow run](../../state-machines.md#workflow-run), [`workflow_version`](../../data-model/12-automation-and-integrations.md#workflow_version), [`workflow_run`](../../data-model/12-automation-and-integrations.md#workflow_run)

## V1-B3 QuickBooks and Slack

As a developer, I add an integration by writing one adapter.

**Status:** Not started · **Needs:** V1-B2 for Slack messages from workflows

**Behaviour**
- QuickBooks receives customers, invoices, payments and credit notes, each once.
- After an outage everything missed is sent, in the right order.
- Lost access stops the sync and asks the owner to connect again.
- Keys of other systems are kept in a secret store, not in the database.

**Decided**
- QuickBooks receives data from us. Changes made there do not come back.
- A record without a matching item in QuickBooks waits for a person. It is not guessed.

**Not here:** CRM and ERP systems (later).

**Done when** QuickBooks is switched off for a day, and afterwards every record exists there once.

**References:** [integration connection](../../state-machines.md#integration-connection), [`external_ref`](../../data-model/12-automation-and-integrations.md#external_ref), [`sync_log`](../../data-model/12-automation-and-integrations.md#sync_log)

## V1-B4 Public API

As a developer of another company, I connect my own system.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Keys with chosen permissions, shown once, revocable at once.
- The same rules as on the screen. The same request with the same key changes data once.
- Signed messages to the other system on every event, repeated when it does not answer.

**Decided**
- REST for common records, GraphQL for everything, both with the same key.
- 10 requests a second per key.

**Not here:** Own clients in several languages.

**Done when** the tests of the commands run again through the API and give the same results.

**References:** [REST](../../api/openapi.yaml), [`api_key`](../../data-model/02-identity-and-access.md#api_key), [`webhook_endpoint`](../../data-model/12-automation-and-integrations.md#webhook_endpoint)

## V1-B5 Second factor and access log

As a developer, I make a stolen password useless.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Owners and admins cannot work without a second factor.
- Secrets are encrypted. Each recovery code works once.
- Access, money and settings changes are logged. The log cannot be changed.

**Decided**
- Second factor: authenticator app or passkey. Not SMS.
- Google sign-in is added here too. It joins a login only after that person has signed in to it.

**Not here:** Single sign-on, directories (version 2.0).

**Done when** a copy of the database does not help to sign in.

**References:** [`auth_factor`](../../data-model/02-identity-and-access.md#auth_factor), [`audit_log`](../../data-model/02-identity-and-access.md#audit_log)

## V1-B6 Export and deletion

As an owner, I get all my data, and it is gone when I leave.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Export in CSV, JSON and original files.
- Closing: 30 days to change one's mind, then deletion everywhere, including files and connected services.
- A restored backup does not bring a deleted company back.
- A single customer can be exported or made anonymous. Invoices stay valid.

**Decided**
- Deletion goes through a list of stores. Each one reports when it is done.
- Invoices that the law requires are kept without other data.

**Not here:** Moving a company to another provider's format.

**Done when** after deletion a search for the company's id finds only what the list of exceptions names.

**References:** [tenant workflow](../../state-machines.md#tenant), [`data_export`](../../data-model/15-shared-infrastructure.md#data_export)

## V1-B7 Operating the service

As an operator, I help a company without looking around in its data.

**Status:** Not started · **Needs:** V1-B1

**Behaviour**
- Operators see the list of companies, plan and status. Not their data.
- Opening a company needs the owner's approval, has a reason and an end, and is logged for both sides.
- An operator can suspend a company and give a plan without a card.

**Decided**
- The console is at its own address with its own schema and database role.
- Emergency access needs two operators, lasts 2 hours and is reported to the owner.

**Not here:** Changing a company's data on its behalf.

**Done when** an operator without approval gets nothing, at the API and in the database.

**References:** [operator schema](../../api/graphql/operator.graphql), [`support_access_grant`](../../data-model/02-identity-and-access.md#support_access_grant)

## V1-B8 AI, second step

As a customer, I can also ask about and change my visit in the chat.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- After a code sent to the known phone or email, AI shows, moves and cancels the customer's own visits.
- The staff assistant answers only what the person may see on the screen.
- It drafts quotes for a person to send, and suggests replies in the inbox.
- 300 test conversations from real use run before every change of model, instructions or tools. One successful attack stops the release.

**Decided**
- The customer gets a code at the phone or email that is already stored, never at a new one.
- The test conversations come from the pilot, without names and contacts.

**Not here:** AI that acts without a question from a person.

**Done when** the 300 conversations pass, and every attack fails.

**References:** [`evaluation_run`](../../data-model/11-conversations-and-ai.md#evaluation_run), `replySuggestions`

## V1-B9 Own lists and fields

As a developer, I let a company use its own words without changing code.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [CRM](../../data-model/04-crm.md), [catalog](../../data-model/05-catalog.md)

**Build**
- `src/modules/crm`: sources, stages, tags, own fields.
- `src/modules/catalog`: categories, bundles, several price lists.

Tables: [`tag`](../../data-model/04-crm.md#tag), [`tagging`](../../data-model/04-crm.md#tagging), [`custom_field_definition`](../../data-model/15-shared-infrastructure.md#custom_field_definition), [`catalog_category`](../../data-model/05-catalog.md#catalog_category), [`bundle_component`](../../data-model/05-catalog.md#bundle_component)
Operations: `leadSourceSave`, `pipelineSave`, `tags`, `tagSave`, `customFields`, `customFieldSave`, `catalogCategories`, `catalogCategorySave`; more in `priceListSave`, `catalogItemSave`, `pricing`

**Behaviour**
- Each stage belongs to one lead status. A pipeline keeps at least one stage for each status except `disqualified`. A stage with leads can be removed only if another stage of the same status remains. Its leads move there.
- A stage for `new` can have a time limit. Then `firstResponseDueAt` is filled, counted in opening hours. When it passes, the owner of the lead is told. Without an owner, everyone with `lead.manage` and the range "all" is told.
- Own fields exist for customers, leads, orders and services. Their types are text, number, date, yes or no, and choice. The type cannot change later.
- A required own field is checked when a member saves. Bookings by AI, the portal and the import are accepted without it.
- Price of a line: the list of the customer, then the list of the location, then "Standard". In a list, the highest quantity step that fits counts. Lists outside their dates are skipped.
- A bundle is one line with its own price. Its duration is the sum of its services, and its skills are those of all its services.

**Decided**
- One pipeline per company.
- 20 own fields per kind of record, 12 stages, 100 tags, 10 price lists.
- A bundle contains services only, and no other bundle.
- Archived sources, fields and categories stay on old records and cannot be chosen again.

**Not here:** Several pipelines, formulas, own fields in documents, stock in bundles (later).

**Done when**
1. A removed stage, with leads moved at the same time by another person, leaves every lead in an existing stage.
2. A table of 20 hand-calculated prices, with lists for customer, location, dates and quantity, gives the same result in `pricing`, the order and the quote.
3. An AI booking for a customer with a missing required field succeeds.
