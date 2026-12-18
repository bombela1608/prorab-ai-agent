# v1.0: Frontend

What an owner needs to buy, run and leave the product alone.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

**For all stories**
- The rules [for all stories of the MVP](../mvp/frontend.md) and [of the pilot](../pilot/frontend.md) also count here.
- The mock gets the v1.0 schema and the [v1.0 transitions](../../state-machines.md#v10-transitions) with the first story that needs them. F1 adds the fixtures for a company in trial, with a failed payment, in read-only and closing.
- A feature that is not in the plan is visible with `UpgradePrompt`. The component tells an owner how to change the plan, and everyone else whom to ask.
- `useFeature(feature)` reads the entitlements that come with the shell. Components do not compare names of plans.
- An action that answers `confirm_identity` opens IdentityConfirm and then continues by itself, with the same idempotency key. F5 builds the component. Until then the mock accepts every confirmation.

## Screens

Staff routes follow `/t/{slug}`. The last column names parts of the wireframe that come later. The story decides if a wireframe differs from it.

| Route | Wireframes | Story | Not in v1.0 |
|---|---|---|---|
| `/settings/billing` | [plan](../../wireframes/billing.svg) | F1 | Voice minutes |
| All pages in read-only | [read-only](../../wireframes/read-only.svg) | F1 | — |
| All pages of a suspended or closing company | [closed](../../wireframes/company-closed.svg) | F1 | — |
| `/workflows` | [workflows](../../wireframes/workflows.svg) | F2 | — |
| `/workflows/[id]` | [editor](../../wireframes/workflow-editor.svg) | F2 | — |
| `/workflows/runs`, `/workflows/runs/[id]` | [runs](../../wireframes/workflow-runs.svg) | F2 | — |
| `/tasks` | [tasks](../../wireframes/tasks.svg), [approval](../../wireframes/approval.svg) | F2 | — |
| `/settings/integrations`, `/settings/integrations/[id]` | [integrations](../../wireframes/integrations.svg) | F3 | Tab CRM |
| `/reports/[key]` | [reports](../../wireframes/reports.svg) | F4 | — |
| `/account/security` | [security](../../wireframes/account-security.svg) | F5 | Microsoft |
| `/account/sign-in`, `/account/sign-up` | [sign in](../../wireframes/sign-in.svg), [create login](../../wireframes/create-login.svg) | F5 | — |
| `/account/sign-in/code` | [code](../../wireframes/mfa-check.svg) | F5 | — |
| `/account/sign-in/setup` | [set up](../../wireframes/sign-in-setup.svg) | F5 | — |
| `/account/terms` | [new terms](../../wireframes/terms.svg) | F5 | — |
| Dialog on sensitive pages | [confirm identity](../../wireframes/identity-confirm.svg) | F5 | — |
| `/customers/[id]` | [delete personal data](../../wireframes/customer-anonymise.svg) | F5 | — |
| `/settings/data` | [data](../../wireframes/data-and-closing.svg) | F5 | — |
| `/settings/audit` | [log](../../wireframes/audit-log.svg) | F5 | — |
| `/` | [start](../../wireframes/setup-start.svg) | F6 | — |
| Help on all pages | [help](../../wireframes/help.svg) | F6 | — |
| `/inbox/[id]`, `/assistant` | [assistant](../../wireframes/agent-assist.svg) | F7 | "Suggested action" |
| Chat on the website, portal `/chat` | [code and move](../../wireframes/chat-move.svg) | F7 | — |
| `/settings/lists` | [lists](../../wireframes/own-lists.svg) | F8 | — |
| `/services/[id]` | [service](../../wireframes/catalog-item.svg) | F8 | Tax category, travel fee |
| `/settings/developers` | [API and webhooks](../../wireframes/developers.svg) | F9 | — |
| `/settings/support` | [support access](../../wireframes/support-access.svg) | F10 | "Edit" |
| Console `/companies` | [companies](../../wireframes/operator-tenants.svg) | F10 | — |
| Console `/companies/[id]` | [company](../../wireframes/operator-tenant.svg) | F10 | — |
| Console `/log` | [log](../../wireframes/operator-log.svg) | F10 | — |

The menu gets Assistant, Reports and Workflows. Settings gets Plan, Integrations, Lists, Developers, Data, Log and Support access. "My account" gets Security.

## V1-F1 Plans and billing

As an owner, I choose a plan, pay and change it myself.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B1](backend.md#v1-b1-plans-trial-limits), [subscription workflow](../../state-machines.md#subscription); wireframes [plan](../../wireframes/billing.svg), [read-only](../../wireframes/read-only.svg), [closed](../../wireframes/company-closed.svg)

**Build:** `/settings/billing`, the bar of the shell, read-only and suspended states of all pages; component UpgradePrompt
Operations: `subscription`, `plans`, `planChangePreview`, `planPurchase`, `planChange`, `subscriptionCancel`, `subscriptionCancelRevert`, `billingPortalOpen`, `tenant`

**Behaviour**
- The trial shows the days left, in the bar for owners only. From 3 days on, admins see it too. The day comes from `Tenant.trialEndsAt`.
- After the trial everything can be read, and changing buttons say why they are disabled. The bar says until when the data is kept, and leads an owner to the plan page. Others read who the owners are, from `Tenant.ownerNames`.
- The plan page shows use against the limits, the day of the next payment and the card.
- A change shows today's price, the next bill and everything that blocks a smaller plan. Each blocker links to the page where it can be solved, such as the members.
- After paying, the page says that the payment is being confirmed, and changes by itself.
- Reaching a limit explains it and leads to the plan page.
- A failed payment shows in the bar what to do and the last day. The button opens the page for the card.
- Cancelling names the last day, what stops then, and how long the data is kept. It asks for a reason, which can be skipped. "Keep the plan" takes it back.
- A company with a contract sees its end and whom to write to, and no prices of other plans.
- In a company that is suspended or closing, every page shows one text with the reason and a contact. An owner sees the button to undo the closing.

**Decided**
- Prices come from the server, not from the page. They are the same as on the public website.
- Payment for our plans is made on Stripe's page.
- The portal of a company in read-only shows visits, quotes and invoices, and the phone number of the company in place of buttons. It never mentions the plan.

**Not here:** Contracts and invoices by hand.

**Done when**
1. Each state of the subscription is shown correctly with simulated time.
2. A test opens every page of MVP, pilot and v1.0 in read-only, and finds no active button that the server refuses.
3. A specialist, an admin and an owner each see the right text at each limit.

## V1-F2 Automation

As an owner, I let routine work run by itself without programming.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B2](backend.md#v1-b2-automation), [workflow run](../../state-machines.md#workflow-run); wireframes [editor](../../wireframes/workflow-editor.svg), [runs](../../wireframes/workflow-runs.svg), [workflows](../../wireframes/workflows.svg), [approval](../../wireframes/approval.svg)

**Build:** `/workflows`, `/workflows/[id]`, `/workflows/runs`, `/workflows/runs/[id]`; components FlowCanvas, RuleBuilder; approvals on `/tasks`
Operations: `workflows`, `workflow`, `workflowCatalog`, `workflowTemplates`, `workflowFromTemplate`, `workflowSave`, `workflowTest`, `workflowPublish`, `workflowEnable`, `workflowHookRenew`, `workflowSecrets`, `workflowSecretSave`, `workflowTrigger`, `workflowRuns`, `workflowRun`, `workflowRunCancel`, `workflowRunRetry`, `approvals`, `approvalDecide`

**Behaviour**
- Templates are switched on with a few settings: reply to a new lead, quote follow-up, waiting lead, overdue invoice, request for a review. Each shows one sentence that says when it runs and what the customer receives.
- The page lists the workflows with a switch, the last run, and the number of failed runs of the last 7 days.
- The editor builds trigger, conditions and actions. Mistakes are shown at the step, and the list of mistakes leads to it.
- A condition is built from field, comparison and value. Its sentence is shown in words. A person who knows CEL can write it directly.
- A text for customers shows its fields as labels, in English and Spanish, with an example. It counts the SMS that it needs.
- Drafts save themselves, 1 second after a change. "Publish" says what is different from the running version, and that runs in progress keep the old one.
- A test run shows what would happen, with a record that the person chooses, and sends nothing. The branch that was taken is marked.
- The history shows each run, its record, its steps, and why it failed. A failed run can be continued or cancelled. `result_unknown` asks whether the step arrived.
- A step that waits for approval is a task of the person. The task shows the whole text or change, and can be approved, or refused with a reason.
- With a plan without the editor, templates work, and "New workflow" shows `UpgradePrompt`.

**Decided**
- The editor is a list of steps on phones and a canvas on larger screens. Both have the same actions, and the list works with the keyboard alone.
- Every step type describes its form itself, through `workflowCatalog`. A new step type needs no change of the editor.
- The address of a hook and keys are shown once.
- A template that was changed in the editor is a workflow of one's own from then on.

**Not here:** Sharing workflows between companies.

**Done when**
1. A person without technical training turns on a template in 3 minutes. Tested by hand with five people.
2. The editor shows a new type of step, added only to the mock, with its form.
3. Each problem that `workflowPublish` can return is shown at the right step.

## V1-F3 Integrations

As an owner, I connect QuickBooks and Slack and see that it works.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B3](backend.md#v1-b3-quickbooks-and-slack); wireframe [integrations](../../wireframes/integrations.svg)

**Build:** `/settings/integrations`, `/settings/integrations/[id]`
Operations: `integrationProviders`, `integrationConnections`, `integrationConnect`, `integrationDisconnect`, `integrationSettingsSave`, `integrationOptions`, `syncCounts`, `syncItems`, `syncLog`, `syncRetry`, `syncResolve`, `catalogItems`

**Behaviour**
- The real state is shown: connected, trying again, needs a new sign-in. With the time of the last success.
- Connecting QuickBooks has three steps: sign in there, choose the start day, and choose items and accounts. It can be left and continued. Nothing is sent before the last step.
- Before the last step, the page shows how many invoices, payments and credit notes will be sent.
- Records that could not be sent are listed with the reason in words, what helps, and a button for it. They can be repeated one by one or all together.
- Records that must be entered by hand are in their own list, with amount, date and "Done".
- Disconnecting says what stays in the other system, and what stops. For Stripe it says that invoices lose their payment link.
- The page of an invoice and of a customer shows whether it is in QuickBooks, with a link to it there.

**Decided**
- Only integrations that work are shown.
- Stripe is on the same page. Its settings stay at `/settings/payments`.

**Not here:** More than QuickBooks, Slack and Stripe.

**Done when**
1. A lost connection is visible within one hour and can be repaired from this page.
2. A bookkeeper solves each reason of V1-B3 with the help on the page. Tested by hand.

## V1-F4 Reports

As an owner, I see where requests and money come from.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B10](backend.md#v1-b10-reports); wireframe [reports](../../wireframes/reports.svg)

**Build:** `/reports/[key]`; component Chart; the chart of the dashboard
Operations: `basicReport`, `reportRecords`, `reportExportCsv`, `ownerDashboard`, `locations`

**Behaviour**
- Revenue, orders, won leads, lead sources, response time, share solved by AI, and unpaid invoices. Filters are period, location and employee, if the report has them. The choices of the employee filter are the rows of the report grouped by employee, so finance needs no `employee.read`.
- The page shows the total, the change to the period before, a chart, and a table.
- Each number opens the records behind it. Each record opens its page.
- Download as CSV.
- A sentence below each title says what is counted.
- A person sees only the reports of their role. The first one opens.

**Decided**
- Seven fixed reports. There is no editor for reports.
- Filters are in the address of the page. The start value is this month.
- A column that the person may not see is missing, not empty.

**Not here:** Forecasts, explanations, BI tools (later).

**Done when**
1. Each number equals the sum of the records it opens.
2. Every chart can be read in its table with a screen reader.
3. The revenue on the dashboard and in the report is equal for the same period.

## V1-F5 Security and own data

As an owner, I protect the account and can leave with my data.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B5](backend.md#v1-b5-second-factor-and-access-log), [V1-B6](backend.md#v1-b6-export-and-deletion); wireframes [security](../../wireframes/account-security.svg), [code](../../wireframes/mfa-check.svg), [data](../../wireframes/data-and-closing.svg), [log](../../wireframes/audit-log.svg), [set up](../../wireframes/sign-in-setup.svg), [new terms](../../wireframes/terms.svg), [confirm identity](../../wireframes/identity-confirm.svg), [delete personal data](../../wireframes/customer-anonymise.svg), [sign in](../../wireframes/sign-in.svg)

**Build:** `/account/security`, `/account/sign-in/code`, `/account/sign-in/setup`, `/account/terms`, `/settings/data`, `/settings/audit`, more on `/account/sign-in`, `/account/sign-up` and `/customers/[id]`; component IdentityConfirm
Operations: `account`, `mfaSetupStart`, `mfaSetupConfirm`, `passkeyAddStart`, `passkeyAddFinish`, `factorRemove`, `recoveryCodesRenew`, `providerUnlink`, `termsAccept`, `tenantExport`, `dataExports`, `tenantClose`, `tenantCloseCancel`, `customerExport`, `customerAnonymise`, `auditLog`; REST `/auth/mfa`, `/auth/confirm`, `/auth/passkey/...`, `/auth/oauth/google`

**Behaviour**
- Second factor with an authenticator app or passkey. The setup offers the passkey first, if the device has one. The app shows a QR code and the same key as text.
- Recovery codes are shown once, with copy and download. The page goes on only after "I have saved them".
- An owner or admin without a factor comes to the setup after sign-in. The page says why, and that it takes about one minute.
- The page for the code accepts a pasted code and sends it by itself. It offers the passkey and a recovery code. Below 3 codes left, it offers new ones.
- Sign-in and sign-up offer Google. If a login with this email exists, the page asks for its password once and says why.
- Sensitive pages ask for a confirmation. It counts for 10 minutes.
- Export of everything starts with one button. The page can be left. Exports are listed with size and last day.
- Closing the company says what happens to staff, customers, planned visits and the plan. It needs the typed name and can be undone for 30 days. It offers the export first.
- A log shows who changed access, money and settings. It can be filtered by person, kind and period. A row opens the values before and after.
- The page of a customer offers "Export data" and "Delete personal data". The second one lists what goes and what must stay.
- New terms are shown with a summary of what changed. An owner accepts them for the company.

**Decided**
- The last second factor of an owner or admin cannot be removed. The button is disabled and says why.
- Recovery codes are shown once.
- The texts of the kinds in the log are in the message files.

**Not here:** Single sign-on of large companies (version 2.0).

**Done when**
1. An owner who lost the phone gets in with a recovery code.
2. Five people without technical training set up a second factor without help. Tested by hand.
3. A form that needs a confirmation keeps what was typed, also when the confirmation fails twice.

## V1-F6 Help without us

As a new owner, I get to the first booking alone.

**Status:** Not started · **Needs:** F1

**Read first:** [MVP-F3](../mvp/frontend.md#mvp-f3-company-setup), [PILOT-F3](../pilot/frontend.md#pilot-f3-ai-settings-and-knowledge); wireframes [start](../../wireframes/setup-start.svg), [help](../../wireframes/help.svg)

**Build:** more on `/`, the help panel, the public website; `src/modules/company`: example data
Tables: [`example_record`](../../data-model/15-shared-infrastructure.md#example_record)
Operations: `onboarding`, `exampleDataAdd`, `exampleDataRemove`, `Tenant.hasExampleData`, `isExample` of customer, lead, order, visit and invoice, `tenantSettingSet`, `plans`

**Behaviour**
- The start page leads through the setup. After address, services, tax and team come three more steps: try the assistant, put the chat on the website, connect Stripe. These can be skipped. The setting `onboarding.skipped` holds the keys of the skipped steps.
- After sign-up, the owner chooses between "Start empty" and "Look around with example data". The data fits the industry: 10 customers, 5 leads, 8 orders, visits of this and the next week, 4 invoices. The choice is shown until it is made. The setting `onboarding.chosen` then becomes true.
- Example data is marked with a word on each record. A bar offers to remove it. Removing deletes exactly these records, and says which of them were used in own orders and therefore stay, from `kept`.
- Example customers get no message, and their invoices have no payment link.
- Help is reachable from every page. It opens a panel with the article for this page, the search and the form to write to us. The form sends the page and the request id, and no data of customers.
- The public website shows plans and prices, and leads to sign-up.

**Decided**
- Example data is marked and can be removed at once.
- It uses its own numbers, such as `EX-1`, and not those of the company, so the first real invoice is `INV-1`. It is not in reports, limits and exports.
- Articles are Markdown files in the repository, in English. A page without its own article opens the search. `npm run check` fails if an article names a page that does not exist.
- Messages from the form arrive by email at our support address.

**Not here:** Videos and courses, chat with our support.

**Done when**
1. Five people who have never seen the product reach a test booking without help.
2. After "Remove", a company with three own orders has exactly its own records, and its next numbers have no gap.
3. The prices on the website and on the plan page come from the same source.

## V1-F7 AI for customers and staff

As a member of the team, I answer faster, and customers change visits in the chat.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B8](backend.md#v1-b8-ai-second-step); wireframes [assistant](../../wireframes/agent-assist.svg), [booking](../../wireframes/ai-booking.svg), [code and move](../../wireframes/chat-move.svg)

**Build:** more in `widget/`, portal `/chat`, `/inbox/[id]`, `/leads/[id]` and `/settings/knowledge`; `/assistant`; component SuggestionCard
Operations: `replySuggestions`, `assistantAsk`, `quoteDraftSuggest`, `aiFeedback`, `knowledgeApprove`, `knowledgeReject`, `tenantSettingSet`; REST `/widget/verification`, `/widget/verification/confirm`, `/widget/proposals/{id}/confirm`

**Behaviour**

*Inbox*
- "Suggest a reply" shows a suggestion with its sources. I use, edit or ignore it. Nothing is sent alone.
- "Use" puts the text into an empty field. If the field has text, the page asks whether to replace it or add to it.
- "Draft a quote" on a conversation or a lead opens the draft. Lines without a service are marked.

*Assistant*
- I can ask about leads, jobs and revenue, and it opens the records behind the answer. It says when it does not know.
- The page offers three example questions for the role.
- Each answer has "Right" and "Wrong". "Wrong" asks what would be right.

*Chat*
- A customer confirms a code and then sees, moves or cancels their own visits. The code can be pasted.
- The card for moving shows the old and the new time. The card for cancelling shows the fee or says that the company decides.
- "Change" on the card of a booking starts the same path.
- After 30 minutes without use, the chat asks for a new code and keeps its messages.

*Knowledge*
- With review switched on, waiting documents are on top, with the text that AI would quote, next to the version in use.

**Decided**
- Text made by AI is always marked. The mark is for staff. In the chat, customers see the AI badge of the pilot.
- A suggestion is made only after the button is pressed, because each one costs money.

**Not here:** AI that answers staff without showing its sources.

**Done when**
1. A suggestion never replaces text that a person has already typed, without a question.
2. A new message of the customer marks an older suggestion as old.
3. The path with the code works in the widget, in the portal and with a screen reader, in English and Spanish.

## V1-F8 Own lists and fields

As an owner, I use our own words for stages, sources, tags and services.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B9](backend.md#v1-b9-own-lists-and-fields); wireframes [lists](../../wireframes/own-lists.svg), [service](../../wireframes/catalog-item.svg)

**Build:** `/settings/lists`, more on `/leads`, `/customers`, `/services` and the forms of customer, lead and order
Operations: `leadSources`, `leadSourceSave`, `pipelines`, `pipelineSave`, `tags`, `tagSave`, `tagDelete`, `customFields`, `customFieldSave`, `catalogCategories`, `catalogCategorySave`, `catalogItemSave`, `priceLists`, `priceListSave`, `pricing`

**Behaviour**
- The page has the tabs Stages, Sources, Tags, Fields, Categories and Price lists.
- Stages are moved by dragging or by a menu. Each says in words which status it has. Removing one asks where its leads go.
- Own fields appear in the form, on the page of the record, and not in documents. Their order can be changed.
- Customers can be filtered by tags, services by category.
- Prices are edited in a grid, and can be pasted from a spreadsheet. A check shows the price for a customer, a date and a quantity, and the list it comes from.
- A bundle is made on the page of services. It shows its services, the sum of their prices, and its own price.
- A lead that waits too long for the first answer is marked on the board, with the time since then.
- A source above the limit of the plan shows `UpgradePrompt`.

**Decided**
- "Own field" shows how many records use it before it is archived.
- Changes to stages are saved together with one button. Others who have the board open get the new columns, and keep the card that they are dragging.

**Not here:** Own names for records and menus (version 2.0), import of services.

**Done when**
1. A company changes all stages while leads are open, and the board shows every lead once.
2. 200 prices pasted from a spreadsheet are saved, with each wrong cell marked.
3. A required field stops the form of a member with a clear text, and shows as "missing" on a customer that AI created.

## V1-F9 Keys and webhooks

As an admin, I give our developer access and see whether it works.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B4](backend.md#v1-b4-public-api); wireframe [API and webhooks](../../wireframes/developers.svg)

**Build:** `/settings/developers`
Operations: `apiKeys`, `apiKeyCreate`, `apiKeyRevoke`, `webhookEndpoints`, `webhookEndpointSave`, `webhookEndpointDelete`, `webhookSecretRenew`, `webhookDeliveries`, `webhookReplay`

**Behaviour**
- A new key asks for a name, permissions in groups, each with a sentence, and a last day. "Only read" chooses all permissions for reading.
- The key and the secret of a webhook are shown once, with a button to copy. Closing the dialog asks first.
- The list shows the beginning of the key, its permissions, who made it, and when it was used last. A key without use for 90 days is marked.
- Revoking says that programs with this key stop at once.
- A webhook has an address and chosen kinds of events. The log shows each delivery with the answer and the time. One can be sent again.
- An address that was switched off after failures says since when, and can be switched on again.
- The page links to the description of the API, with the address and an example call for this company.

**Decided**
- Permissions that a key can never have are not shown. Those that the person does not have are disabled, with the reason.

**Not here:** Trying out calls in the page, statistics of use.

**Done when**
1. A developer who does not know the product reads customers with a key, and receives a webhook, within 15 minutes. Tested by hand.
2. The key is in no log of the browser, address or cache after the dialog is closed.

## V1-F10 Support access and console

As an owner, I decide when support looks into my company. As an operator, I see which companies need help.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B7](backend.md#v1-b7-operating-the-service); wireframes [support access](../../wireframes/support-access.svg), [companies](../../wireframes/operator-tenants.svg), [company](../../wireframes/operator-tenant.svg), [log](../../wireframes/operator-log.svg)

**Build:** `/settings/support`; the console on `ops.<platform>` with `/companies`, `/companies/[id]` and `/log`; component OpsShell
Operations: `supportGrants`, `supportGrantApprove`, `supportGrantRevoke`; all operations of the [operator schema](../../api/graphql/operator.graphql) that V1-B7 names

**Behaviour**

*Company*
- An open request is shown in a bar to owner and admins. It names the operator, the reason, and what support can see.
- Approving asks for the end: 2 hours, today, or a chosen day within 7 days. Refusing needs no reason.
- While support looks in, a bar is shown to owner and admins, with the button "End access".
- The history shows every access, with the pages from `SupportGrant.pages`. Emergency ones are marked.

*Console*
- The list can be filtered by status, plan and "needs attention": failed payment, over a limit for 2 months, failed jobs, stopped connection.
- The page of a company shows plan, use, contract, state of its connections, and its accesses. It shows no customer, amount or message.
- Each action asks for a reason and repeats what happens for the company. A request that needs a second operator, such as emergency access or deleting a company, waits on the page until another operator approves it.
- During support access, the pages of the company have a bar in another color, with the time left. Buttons that change data are hidden.

**Decided**
- The console has its own look, so nobody confuses it with a company.
- It is in English only and is made for a desktop.

**Not here:** Editing on behalf of a company, tickets, moving a company to another database.

**Done when**
1. An owner approves a request from the email on a phone in two steps after sign-in.
2. "End access" closes the open page of the operator within 10 seconds.
3. Each page of the console works with the mock in which every company has another status.
