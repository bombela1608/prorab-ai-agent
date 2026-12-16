# v1.0: Frontend

What an owner needs to buy, run and leave the product alone.

Start with the [milestones page](../README.md): decisions for all stories, commands, terms. Where the code goes and which tables a story creates is added before this phase starts, with what we learned until then.

## V1-F1 Plans and billing

As an owner, I choose a plan, pay and change it myself.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- The trial shows the days left. After it everything can be read, and changing buttons say why they are disabled.
- The plan page shows use against the limits.
- A change shows today's price, the next invoice and everything that blocks a smaller plan.
- Reaching a limit explains it and leads to the plan page.

**Decided**
- Prices come from the server, not from the page.
- Payment for our plans is made on Stripe's page.

**Not here:** Contracts and invoices by hand.

**Done when** each state of the subscription is shown correctly with simulated time.

**References:** `plans`, `planChangePreview`, `planPurchase`, `planChange`; wireframes [billing](../../wireframes/billing.svg), [read-only](../../wireframes/read-only.svg)

## V1-F2 Automation

As an owner, I let routine work run by itself without programming.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Templates are switched on with a few settings: reply to a new lead, quote follow-up, reminder, overdue invoice, request for a review.
- The editor builds trigger, condition and action. Mistakes are shown at the step.
- A test run shows what would happen and sends nothing.
- The history shows each run and why it failed.

**Decided**
- The editor is a list of steps on phones and a canvas on larger screens.
- Every step type describes its form itself.

**Not here:** Sharing workflows between companies.

**Done when** a person without technical training turns on a template in 3 minutes. Tested by hand.

**References:** `workflowTemplates`, `workflowSave`, `workflowTest`, `workflowPublish`; wireframes [editor](../../wireframes/workflow-editor.svg), [runs](../../wireframes/workflow-runs.svg)

## V1-F3 Integrations

As an owner, I connect QuickBooks and Slack and see that it works.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- The real state is shown: connected, needs a new sign-in, failing.
- Records that could not be sent are listed with the reason and can be repeated.

**Decided**
- Only integrations that work are shown.

**Not here:** More than QuickBooks, Slack and Stripe.

**Done when** a lost connection is visible within one hour and can be repaired from this page.

**References:** `integrationConnections`, `integrationConnect`, `syncLog`, `syncRetry`; wireframe [integrations](../../wireframes/integrations.svg)

## V1-F4 Reports

As an owner, I see where requests and money come from.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Revenue, orders, lead sources, response time, share solved by AI, unpaid invoices, by period and employee.
- Each number opens the records behind it. Download as CSV.

**Decided**
- Seven fixed reports. There is no editor for reports.

**Not here:** Forecasts, explanations, BI tools (later).

**Done when** each number equals the sum of the records it opens.

**References:** `basicReport`, `reportExportCsv`; wireframe [reports](../../wireframes/reports.svg)

## V1-F5 Security and own data

As an owner, I protect the account and can leave with my data.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- Second factor with an authenticator app or passkey, recovery codes shown once.
- Sensitive pages ask for the password again.
- Export of everything. Closing the company needs its typed name and can be undone for 30 days.
- A log shows who changed access, money and settings.

**Decided**
- The last second factor of an owner or admin cannot be removed.
- Recovery codes are shown once.

**Not here:** Single sign-on of large companies (version 2.0).

**Done when** an owner who lost the phone gets in with a recovery code.

**References:** `mfaSetupStart`, `tenantExport`, `tenantClose`, `auditLog`; wireframes [account](../../wireframes/account-security.svg), [data](../../wireframes/data-and-closing.svg)

## V1-F6 Help without us

As a new owner, I get to the first booking alone.

**Status:** Not started · **Needs:** F1

**Behaviour**
- The start page leads through the setup with example data that can be removed.
- Help is reachable from every page.
- The public website shows plans and prices, and leads to sign-up.

**Decided**
- Example data is marked and can be removed at once.

**Not here:** Videos and courses.

**Done when** five people who have never seen the product reach a test booking without help.

## V1-F7 AI for customers and staff

As a member of the team, I answer faster, and customers change visits in the chat.

**Status:** Not started · **Needs:** PILOT-I5

**Behaviour**
- The inbox suggests a reply with its sources. I use, edit or ignore it. Nothing is sent alone.
- I can ask the assistant about leads, jobs and revenue, and it opens the records behind the answer.
- In the chat, a customer confirms a code and then sees, moves or cancels their own visits.

**Decided**
- Text made by AI is always marked.

**Not here:** AI that answers staff without showing its sources.

**Done when** a suggestion never replaces text that a person has already typed.

**References:** `replySuggestions`, `assistantAsk`; wireframe [assistant](../../wireframes/agent-assist.svg)

## V1-F8 Own lists and fields

As an owner, I use our own words for stages, sources, tags and services.

**Status:** Not started · **Needs:** PILOT-I5

**Read first:** [V1-B9](backend.md#v1-b9-own-lists-and-fields); wireframes [lists](../../wireframes/own-lists.svg), [service](../../wireframes/catalog-item.svg)

**Build:** `/settings/lists`, more on `/leads`, `/customers`, `/services` and the forms of customer, lead and order
Operations: `leadSources`, `leadSourceSave`, `pipelines`, `pipelineSave`, `tags`, `tagSave`, `customFields`, `customFieldSave`, `catalogCategories`, `catalogCategorySave`, `priceLists`, `priceListSave`, `pricing`

**Behaviour**
- The page has the tabs Stages, Sources, Tags, Fields, Categories and Price lists.
- Stages are moved by dragging or by a menu. Each says in words which status it has. Removing one asks where its leads go.
- Own fields appear in the form, on the page of the record, and not in documents.
- Customers can be filtered by tags, services by category.
- Prices are edited in a grid, and can be pasted from a spreadsheet. A check shows the price for a customer, a date and a quantity, and the list it comes from.
- A lead that waits too long for the first answer is marked on the board.

**Decided**
- "Own field" shows how many records use it before it is archived.

**Not here:** Own names for records and menus (version 2.0).

**Done when**
1. A company changes all stages while leads are open, and the board shows every lead once.
2. 200 prices pasted from a spreadsheet are saved, with each wrong cell marked.
