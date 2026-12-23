# Data model

Related: [workflows](state-machines.md) defines every `status` column; [multi-tenancy](multi-tenancy.md) defines how `tenant_id` is enforced; [api](api/README.md) exposes it.

## Core ideas

- **A tenant is one customer company of the platform.** Everything a company owns carries its `tenant_id`.
- **One order model serves all industries.** A repair job, a shop sale, a delivery, a table booking and a furniture order are all a `sales_order` with lines. What differs is how it is fulfilled: by an appointment, a delivery, a production order, stock pickup, or a mix.
- **Staff and customers are different kinds of people.** Staff have one global login and a membership in each company they work for. Customers belong to a single tenant, and the same person buying from two companies is two unrelated records.
- **AI is an actor, not a side channel.** AI actions go through the same commands, permissions and history as human ones, and are recorded with the run that caused them.
- **The platform keeps operational finance, not a general ledger.** Invoices, payments, expenses and budgets live here. Double-entry books stay in QuickBooks, Xero or an ERP.

## Conventions

| Topic | Rule |
|---|---|
| Names | Singular `snake_case`. `app_user` and `sales_order` avoid the SQL reserved words `user` and `order`. |
| Primary key | `id uuid`, version 7, so keys sort by creation time. |
| Tenant scope | Every table marked **T** has `tenant_id uuid not null` and `unique (tenant_id, id)`. |
| References | Between **T** tables, foreign keys are composite: `(tenant_id, customer_id)` references `customer (tenant_id, id)`. A row cannot point at another tenant's row. |
| Money | `bigint` in minor units (cents) plus `currency char(3)`. Never floating point. |
| Quantity | `numeric(14,4)` plus a unit of measure. |
| Time | `timestamptz` in UTC. The display time zone comes from the location, then the tenant. |
| Common columns | Every table has `id` and `created_at`. Tenant-owned tables have `tenant_id`. All except append-only tables have `updated_at` and `version integer` for optimistic locking. These are not repeated in the table descriptions. |
| Position | `point` as longitude, latitude. |
| Deletion | Master data is archived with `archived_at`. Financial documents are never deleted, only voided or credited. Personal data is erased by anonymising the row. |
| Status | A `status` column changes only through a transition defined in [state-machines.md](state-machines.md). |
| Custom fields | `custom jsonb` on `customer`, `lead`, `sales_order` and `catalog_item`, validated against `custom_field_definition`. |

Scope markers used in the tables: **G** is global platform data, **T** is tenant-owned data. Each table name links to its columns, types, references and rules. The same definitions exist as [SQL](data-model/schema.sql).

## Overview

```mermaid
flowchart LR
  subgraph control[Platform]
    platform[Tenants and billing]
    identity[Identity and access]
  end
  subgraph data[Company data]
    org[Organisation and HR]
    crm[CRM]
    catalog[Catalog]
    orders[Orders and scheduling]
    finance[Finance]
    inventory[Inventory and procurement]
    production[Production]
    logistics[Logistics]
    ai[Conversations and AI]
    automation[Automation and integrations]
    marketing[Marketing]
    analytics[Analytics and forecasts]
  end
  platform --> identity
  identity --> org
  ai --> crm
  marketing --> crm
  crm --> orders
  catalog --> orders
  org --> orders
  orders --> finance
  orders --> inventory
  orders --> production
  orders --> logistics
  production --> inventory
  orders --> analytics
  finance --> analytics
  analytics --> automation
  automation --> orders
```

The backbone, from first contact to money received:

```mermaid
erDiagram
  CONVERSATION |o--o{ LEAD : "produces"
  CUSTOMER |o--o{ CONVERSATION : "takes part in"
  CUSTOMER |o--o{ LEAD : "is source of"
  LEAD |o--o{ QUOTE : "receives"
  LEAD |o--o{ SALES_ORDER : "becomes"
  QUOTE |o--o| SALES_ORDER : "is accepted as"
  CUSTOMER ||--o{ SALES_ORDER : "places"
  SALES_ORDER ||--|{ ORDER_LINE : "contains"
  CATALOG_ITEM |o--o{ ORDER_LINE : "is sold as"
  SALES_ORDER ||--o{ APPOINTMENT : "is fulfilled by"
  APPOINTMENT ||--o{ APPOINTMENT_ASSIGNMENT : "is staffed by"
  EMPLOYEE ||--o{ APPOINTMENT_ASSIGNMENT : "works on"
  SALES_ORDER ||--o{ INVOICE : "is billed by"
  INVOICE ||--o{ PAYMENT_ALLOCATION : "is settled by"
  PAYMENT ||--o{ PAYMENT_ALLOCATION : "is split into"
```

## 1. Tenants and billing

| Table | Scope | Purpose |
|---|---|---|
| [`tenant`](data-model/01-tenants-and-billing.md#tenant) | G | A company using the platform |
| [`tenant_placement`](data-model/01-tenants-and-billing.md#tenant_placement) | G | Where the tenant's data lives |
| [`placement_move`](data-model/01-tenants-and-billing.md#placement_move) | G | Move between shared and dedicated |
| [`tenant_job_step`](data-model/01-tenants-and-billing.md#tenant_job_step) | G | Progress of creating or deleting a tenant |
| [`contract`](data-model/01-tenants-and-billing.md#contract) | G | Signed Enterprise or pilot contract |
| [`tenant_domain`](data-model/01-tenants-and-billing.md#tenant_domain) | G | Hostnames that resolve to the tenant |
| [`tenant_branding`](data-model/01-tenants-and-billing.md#tenant_branding) | T | White-label look |
| [`email_domain`](data-model/01-tenants-and-billing.md#email_domain) | T | Own sender domain |
| [`tenant_setting`](data-model/01-tenants-and-billing.md#tenant_setting) | T | Business rules a tenant can tune |
| [`plan`](data-model/01-tenants-and-billing.md#plan) | G | Basic, Professional, Enterprise |
| [`plan_entitlement`](data-model/01-tenants-and-billing.md#plan_entitlement) | G | What a plan allows |
| [`subscription`](data-model/01-tenants-and-billing.md#subscription) | T | The tenant's commercial agreement |
| [`entitlement_override`](data-model/01-tenants-and-billing.md#entitlement_override) | T | Contract exceptions and paid add-ons |
| [`usage_counter`](data-model/01-tenants-and-billing.md#usage_counter) | T | Metered use per month |

A tenant has at most one subscription that is not cancelled or expired, enforced by a partial unique index. Limits are always read through entitlements, never by comparing plan names in code.

## 2. Identity and access

```mermaid
erDiagram
  APP_USER ||--o{ AUTH_IDENTITY : "signs in with"
  APP_USER ||--o{ MEMBERSHIP : "holds"
  TENANT ||--o{ MEMBERSHIP : "employs through"
  ROLE ||--o{ MEMBERSHIP : "is granted by"
  ROLE ||--|{ ROLE_PERMISSION : "consists of"
  MEMBERSHIP ||--o{ MEMBERSHIP_LOCATION : "is limited to"
  MEMBERSHIP |o--o| EMPLOYEE : "is the login of"
  TENANT ||--o{ CUSTOMER : "serves"
  CUSTOMER |o--o{ CUSTOMER_ACCOUNT : "signs in through"
```

| Table | Scope | Purpose |
|---|---|---|
| [`app_user`](data-model/02-identity-and-access.md#app_user) | G | A staff member's login, shared by all their companies |
| [`auth_identity`](data-model/02-identity-and-access.md#auth_identity) | G | A way to sign in |
| [`auth_factor`](data-model/02-identity-and-access.md#auth_factor) | G | Second factors and passkeys of a staff login |
| [`auth_challenge`](data-model/02-identity-and-access.md#auth_challenge) | G | Short-lived step of a sign-in |
| [`terms_acceptance`](data-model/02-identity-and-access.md#terms_acceptance) | G | Proof of accepted legal documents |
| [`account_message`](data-model/02-identity-and-access.md#account_message) | G | Email sent to a login, outside any company |
| [`auth_token`](data-model/02-identity-and-access.md#auth_token) | G | One-time tokens: reset, verification, magic link |
| [`user_session`](data-model/02-identity-and-access.md#user_session) | G | Signed-in device of a staff member or customer |
| [`membership`](data-model/02-identity-and-access.md#membership) | T | A user's place in one tenant |
| [`membership_location`](data-model/02-identity-and-access.md#membership_location) | T | Optional limit to some locations |
| [`role`](data-model/02-identity-and-access.md#role) | T | System or tenant-defined role |
| [`role_permission`](data-model/02-identity-and-access.md#role_permission) | T | Permissions of a role |
| [`sso_connection`](data-model/02-identity-and-access.md#sso_connection) | T | Corporate sign-in |
| [`api_key`](data-model/02-identity-and-access.md#api_key) | T | Machine access |
| [`customer_account`](data-model/02-identity-and-access.md#customer_account) | T | Client portal login |
| [`device`](data-model/02-identity-and-access.md#device) | T | Phone that receives push messages |
| [`support_access_grant`](data-model/02-identity-and-access.md#support_access_grant) | T | Time-limited access for platform support |
| [`audit_log`](data-model/02-identity-and-access.md#audit_log) | T | Append-only record of sensitive actions |
| [`log_stream`](data-model/02-identity-and-access.md#log_stream) | T | Export of the audit log to the tenant's tools |
| [`platform_audit_log`](data-model/02-identity-and-access.md#platform_audit_log) | G | Actions by platform operators |

Tokens, API keys and passwords are stored only as hashes.

## 3. Organisation and HR

| Table | Scope | Purpose |
|---|---|---|
| [`location`](data-model/03-organisation-and-hr.md#location) | T | Branch, shop, restaurant or workshop |
| [`department`](data-model/03-organisation-and-hr.md#department) | T | Division used for filtering and budgets |
| [`employee`](data-model/03-organisation-and-hr.md#employee) | T | Anyone who does work, with or without a login |
| [`skill`](data-model/03-organisation-and-hr.md#skill), [`employee_skill`](data-model/03-organisation-and-hr.md#employee_skill) | T | Who can do what |
| [`shift`](data-model/03-organisation-and-hr.md#shift) | T | Planned working time |
| [`time_off`](data-model/03-organisation-and-hr.md#time_off) | T | Absence that blocks scheduling |
| [`time_entry`](data-model/03-organisation-and-hr.md#time_entry) | T | Actual time worked |
| [`shift_template`](data-model/03-organisation-and-hr.md#shift_template) | T | Reusable shift pattern |
| [`shift_swap`](data-model/03-organisation-and-hr.md#shift_swap) | T | Request to exchange a shift |
| [`timesheet`](data-model/03-organisation-and-hr.md#timesheet) | T | Approved time of one employee for a period |
| [`vacancy`](data-model/03-organisation-and-hr.md#vacancy), [`candidate`](data-model/03-organisation-and-hr.md#candidate) | T | Hiring |

Work is assigned to an `employee`, not to a login. A workshop can plan people who never sign in, and history survives when a membership is removed.

## 4. CRM

| Table | Scope | Purpose |
|---|---|---|
| [`customer`](data-model/04-crm.md#customer) | T | Person or company being served |
| [`customer_contact`](data-model/04-crm.md#customer_contact) | T | Ways to reach them, and people inside a company |
| [`customer_address`](data-model/04-crm.md#customer_address) | T | Saved addresses |
| [`consent`](data-model/04-crm.md#consent) | T | Permission to contact, record or process |
| [`lead_source`](data-model/04-crm.md#lead_source) | T | Where demand comes from, limited by plan |
| [`pipeline`](data-model/04-crm.md#pipeline), [`pipeline_stage`](data-model/04-crm.md#pipeline_stage) | T | Tenant-defined stages |
| [`lead`](data-model/04-crm.md#lead) | T | A possible sale |
| [`task`](data-model/04-crm.md#task) | T | A to-do linked to anything |
| [`note`](data-model/04-crm.md#note) | T | Free text on a record |
| [`tag`](data-model/04-crm.md#tag), [`tagging`](data-model/04-crm.md#tagging) | T | Labels |

`pipeline_stage.lead_status` ties each custom stage to one fixed lead status. Tenants can rename and add stages freely, while reports, automations and AI rely on the fixed status.

A lead may exist before its customer. When it is qualified, the platform matches normalized phone and email within the tenant, then links an existing customer or creates one.

## 5. Catalog

| Table | Scope | Purpose |
|---|---|---|
| [`catalog_category`](data-model/05-catalog.md#catalog_category) | T | Grouping |
| [`catalog_item`](data-model/05-catalog.md#catalog_item) | T | Anything sold or consumed |
| [`bundle_component`](data-model/05-catalog.md#bundle_component) | T | Contents of a bundle |
| [`price_list`](data-model/05-catalog.md#price_list), [`price`](data-model/05-catalog.md#price) | T | Prices by segment, location or period |
| [`service_requirement`](data-model/05-catalog.md#service_requirement) | T | What a service needs |
| [`service_area`](data-model/05-catalog.md#service_area) | T | Where a location serves |
| [`tax_rate`](data-model/05-catalog.md#tax_rate) | T | Tax by jurisdiction |

Quote, order and invoice lines copy the description, price and tax rate when they are created. Later catalog changes never alter past documents.

## 6. Orders and scheduling

| Table | Scope | Purpose |
|---|---|---|
| [`quote`](data-model/06-orders-and-scheduling.md#quote) | T | A priced offer, one row per revision |
| [`quote_line`](data-model/06-orders-and-scheduling.md#quote_line) | T | Line of an offer |
| [`sales_order`](data-model/06-orders-and-scheduling.md#sales_order) | T | The agreed commitment to a customer |
| [`order_line`](data-model/06-orders-and-scheduling.md#order_line) | T | What was ordered |
| [`appointment`](data-model/06-orders-and-scheduling.md#appointment) | T | Work, visit or reservation at a set time |
| [`appointment_assignment`](data-model/06-orders-and-scheduling.md#appointment_assignment) | T | Who does it |
| [`resource`](data-model/06-orders-and-scheduling.md#resource) | T | Vehicle, room, table, chair or workstation |
| [`appointment_resource`](data-model/06-orders-and-scheduling.md#appointment_resource) | T | What it occupies |
| [`checklist_template`](data-model/06-orders-and-scheduling.md#checklist_template), [`checklist_result`](data-model/06-orders-and-scheduling.md#checklist_result) | T | Proof of completed work |
| [`delivery`](data-model/06-orders-and-scheduling.md#delivery) | T | Shipment or courier drop |
| [`delivery_line`](data-model/06-orders-and-scheduling.md#delivery_line) | T | What is in the delivery |
| [`delivery_zone`](data-model/06-orders-and-scheduling.md#delivery_zone) | T | Area served by own couriers |

Two people cannot be promised the same slot: overlapping assignments are blocked by a PostgreSQL exclusion constraint on employee and time range, with the same rule for resources of capacity one. Because exclusion constraints cannot look at another table, the time range and an `is_blocking` flag are copied to the assignment rows in the same transaction as the appointment.

`delivery.status` follows the same automaton as an appointment, as explained in [the appointment section](state-machines.md#appointment).

## 7. Finance

| Table | Scope | Purpose |
|---|---|---|
| [`invoice`](data-model/07-finance.md#invoice) | T | Request for payment |
| [`invoice_line`](data-model/07-finance.md#invoice_line) | T | Line of an invoice |
| [`credit_note`](data-model/07-finance.md#credit_note) | T | Reduces an issued invoice |
| [`payment`](data-model/07-finance.md#payment) | T | Money received or attempted |
| [`payment_allocation`](data-model/07-finance.md#payment_allocation) | T | Payment applied to an invoice |
| [`refund`](data-model/07-finance.md#refund) | T | Money returned |
| [`receipt`](data-model/07-finance.md#receipt) | T | Digital receipt |
| [`expense`](data-model/07-finance.md#expense) | T | Money spent |
| [`finance_category`](data-model/07-finance.md#finance_category) | T | Income and expense categories |
| [`budget`](data-model/07-finance.md#budget), [`budget_line`](data-model/07-finance.md#budget_line) | T | Plan to compare with actuals |
| [`bank_account`](data-model/07-finance.md#bank_account), [`bank_transaction`](data-model/07-finance.md#bank_transaction) | T | Imported bank activity |

Invoice balance is `total − credit notes − allocated payments + settled refunds and chargebacks`. "Overdue" is derived from a positive balance and a past `due_at`; it is not a status. Card data never reaches the platform, only the payment provider's references.

## 8. Inventory and procurement

| Table | Scope | Purpose |
|---|---|---|
| [`warehouse`](data-model/08-inventory-and-procurement.md#warehouse) | T | A place holding stock, including a van |
| [`stock_level`](data-model/08-inventory-and-procurement.md#stock_level) | T | Current balance, derived from movements |
| [`stock_movement`](data-model/08-inventory-and-procurement.md#stock_movement) | T | Append-only change of stock |
| [`stock_reservation`](data-model/08-inventory-and-procurement.md#stock_reservation) | T | Stock promised to an order |
| [`stock_count`](data-model/08-inventory-and-procurement.md#stock_count), [`stock_count_line`](data-model/08-inventory-and-procurement.md#stock_count_line) | T | Inventory inspection |
| [`supplier`](data-model/08-inventory-and-procurement.md#supplier) | T | Vendor |
| [`supplier_item`](data-model/08-inventory-and-procurement.md#supplier_item) | T | What a vendor sells |
| [`purchase_order`](data-model/08-inventory-and-procurement.md#purchase_order) | T | Order to a supplier |
| [`purchase_order_line`](data-model/08-inventory-and-procurement.md#purchase_order_line) | T | Line of that order |
| [`goods_receipt`](data-model/08-inventory-and-procurement.md#goods_receipt), [`goods_receipt_line`](data-model/08-inventory-and-procurement.md#goods_receipt_line) | T | What actually arrived |

`stock_movement` is the source of truth. `stock_level` is updated in the same transaction and can be rebuilt from movements.

## 9. Production

| Table | Scope | Purpose |
|---|---|---|
| [`bill_of_materials`](data-model/09-production.md#bill_of_materials), [`bom_line`](data-model/09-production.md#bom_line) | T | Recipe for a product |
| [`routing_step`](data-model/09-production.md#routing_step) | T | Standard operations of the recipe |
| [`production_order`](data-model/09-production.md#production_order) | T | A batch to make |
| [`production_step`](data-model/09-production.md#production_step) | T | Actual operation |

Unit cost is derived from material movements, `time_entry` multiplied by `cost_rate`, and allocated expenses.

## 10. Logistics

| Table | Scope | Purpose |
|---|---|---|
| [`route`](data-model/10-logistics.md#route) | T | One employee's or vehicle's day |
| [`route_stop`](data-model/10-logistics.md#route_stop) | T | Ordered stop |
| [`position_ping`](data-model/10-logistics.md#position_ping) | T | GPS position during work |

`position_ping` is partitioned by day and kept briefly. A customer sees a position only while a specialist is travelling to that customer's own appointment.

## 11. Conversations and AI

```mermaid
erDiagram
  CHANNEL_ACCOUNT ||--o{ CONVERSATION : "receives"
  AI_AGENT |o--o{ CONVERSATION : "handles"
  CONVERSATION ||--o{ MESSAGE : "contains"
  CONVERSATION ||--o{ HANDOFF : "is escalated by"
  CONVERSATION ||--o{ VOICE_CALL : "includes"
  AI_AGENT ||--o{ AI_RUN : "performs"
  AI_RUN ||--o{ AI_TOOL_CALL : "acts through"
  AI_RUN ||--o{ AI_CITATION : "is grounded by"
  KNOWLEDGE_CHUNK ||--o{ AI_CITATION : "is quoted in"
  KNOWLEDGE_DOCUMENT ||--|{ KNOWLEDGE_DOCUMENT_VERSION : "has"
  KNOWLEDGE_DOCUMENT_VERSION ||--o{ KNOWLEDGE_CHUNK : "is split into"
```

| Table | Scope | Purpose |
|---|---|---|
| [`channel_account`](data-model/11-conversations-and-ai.md#channel_account) | T | A tenant's number, mailbox, widget or page |
| [`conversation`](data-model/11-conversations-and-ai.md#conversation) | T | One thread with a customer or staff member |
| [`message`](data-model/11-conversations-and-ai.md#message) | T | One utterance |
| [`voice_call`](data-model/11-conversations-and-ai.md#voice_call) | T | Telephony details |
| [`handoff`](data-model/11-conversations-and-ai.md#handoff) | T | Transfer to a person |
| [`ai_agent`](data-model/11-conversations-and-ai.md#ai_agent) | T | Configured assistant |
| [`ai_run`](data-model/11-conversations-and-ai.md#ai_run) | T | One model execution |
| [`ai_tool_call`](data-model/11-conversations-and-ai.md#ai_tool_call) | T | A command AI issued |
| [`ai_citation`](data-model/11-conversations-and-ai.md#ai_citation) | T | Evidence behind an answer |
| [`ai_cost_hold`](data-model/11-conversations-and-ai.md#ai_cost_hold) | T | The cost a running answer may still spend |
| [`ai_feedback`](data-model/11-conversations-and-ai.md#ai_feedback) | T | Human rating or correction |
| [`custom_tool`](data-model/11-conversations-and-ai.md#custom_tool) | T | Tenant's own API as an AI tool |
| [`agent_test_case`](data-model/11-conversations-and-ai.md#agent_test_case) | T | Tenant's test for an agent |
| [`evaluation_run`](data-model/11-conversations-and-ai.md#evaluation_run) | T | Result of a test run; platform-wide runs belong to our own test tenant |
| [`knowledge_document`](data-model/11-conversations-and-ai.md#knowledge_document) | T | Price list, manual, policy or FAQ |
| [`knowledge_document_version`](data-model/11-conversations-and-ai.md#knowledge_document_version) | T | One uploaded revision |
| [`knowledge_chunk`](data-model/11-conversations-and-ai.md#knowledge_chunk) | T | Searchable fragment |

`knowledge_document.audience` stops internal documents, such as margins or HR policy, from being retrieved in a customer conversation.

## 12. Automation and integrations

| Table | Scope | Purpose |
|---|---|---|
| [`workflow`](data-model/12-automation-and-integrations.md#workflow) | T | A named automation |
| [`workflow_version`](data-model/12-automation-and-integrations.md#workflow_version) | T | Immutable definition |
| [`workflow_run`](data-model/12-automation-and-integrations.md#workflow_run) | T | One execution |
| [`workflow_step_run`](data-model/12-automation-and-integrations.md#workflow_step_run) | T | One step of it |
| [`approval_request`](data-model/12-automation-and-integrations.md#approval_request) | T | Human decision before a risky action |
| [`integration_provider`](data-model/12-automation-and-integrations.md#integration_provider) | G | Catalog of connectors |
| [`integration_connection`](data-model/12-automation-and-integrations.md#integration_connection) | T | A tenant's link to a provider |
| [`external_ref`](data-model/12-automation-and-integrations.md#external_ref) | T | Our record's identity in another system |
| [`sync_item`](data-model/12-automation-and-integrations.md#sync_item) | T | Record that has to be sent to another system |
| [`sync_log`](data-model/12-automation-and-integrations.md#sync_log) | T | One synced or failed record |
| [`field_mapping`](data-model/12-automation-and-integrations.md#field_mapping) | T | Which field matches which, and who owns it |
| [`reconciliation_report`](data-model/12-automation-and-integrations.md#reconciliation_report) | T | Daily comparison with an external system |
| [`webhook_endpoint`](data-model/12-automation-and-integrations.md#webhook_endpoint), [`webhook_delivery`](data-model/12-automation-and-integrations.md#webhook_delivery) | T | Outgoing webhooks |
| [`inbound_event`](data-model/12-automation-and-integrations.md#inbound_event) | T | Incoming webhooks, deduplicated |
| [`notification`](data-model/12-automation-and-integrations.md#notification) | T | Push, SMS, email or in-app notice |
| [`notification_preference`](data-model/12-automation-and-integrations.md#notification_preference) | T | Channels chosen per topic |
| [`message_template`](data-model/12-automation-and-integrations.md#message_template) | T | Approved template for messengers |

Credentials are kept in a secret manager. The database stores only `credential_ref`.

## 13. Marketing

| Table | Scope | Purpose |
|---|---|---|
| [`segment`](data-model/13-marketing.md#segment), [`segment_member`](data-model/13-marketing.md#segment_member) | T | Customer groups |
| [`campaign`](data-model/13-marketing.md#campaign) | T | Ad or messaging campaign |
| [`campaign_recipient`](data-model/13-marketing.md#campaign_recipient) | T | One person in one campaign |
| [`campaign_metric`](data-model/13-marketing.md#campaign_metric) | T | Daily results |
| [`attribution`](data-model/13-marketing.md#attribution) | T | Link from demand to its cause |
| [`survey`](data-model/13-marketing.md#survey), [`survey_response`](data-model/13-marketing.md#survey_response) | T | Feedback and satisfaction |

## 14. Analytics and forecasts

| Table | Scope | Purpose |
|---|---|---|
| [`metric_definition`](data-model/14-analytics-and-forecasts.md#metric_definition) | G | Shared meaning of each KPI |
| [`metric_value`](data-model/14-analytics-and-forecasts.md#metric_value) | T | KPI per period and dimension |
| [`insight`](data-model/14-analytics-and-forecasts.md#insight) | T | Explanation of a change |
| [`forecast`](data-model/14-analytics-and-forecasts.md#forecast), [`forecast_point`](data-model/14-analytics-and-forecasts.md#forecast_point) | T | Prediction with uncertainty |
| [`scenario`](data-model/14-analytics-and-forecasts.md#scenario) | T | What-if analysis |
| [`anomaly`](data-model/14-analytics-and-forecasts.md#anomaly) | T | Detected deviation or risk |
| [`recommendation`](data-model/14-analytics-and-forecasts.md#recommendation) | T | Suggested response |
| [`report`](data-model/14-analytics-and-forecasts.md#report) | T | Generated or scheduled report |
| [`prediction`](data-model/14-analytics-and-forecasts.md#prediction) | T | Probability with reasons |
| [`bi_credential`](data-model/14-analytics-and-forecasts.md#bi_credential) | T | Read-only warehouse access |

KPIs are computed from operational data outside the request path. `data_version` records which snapshot produced a number, so an old report can be explained later.

## 15. Shared infrastructure

| Table | Scope | Purpose |
|---|---|---|
| [`file_object`](data-model/15-shared-infrastructure.md#file_object) | T | Stored file |
| [`attachment`](data-model/15-shared-infrastructure.md#attachment) | T | File linked to a record |
| [`document_sequence`](data-model/15-shared-infrastructure.md#document_sequence) | T | Human-readable numbering |
| [`custom_field_definition`](data-model/15-shared-infrastructure.md#custom_field_definition) | T | Tenant-defined fields |
| [`state_transition`](data-model/15-shared-infrastructure.md#state_transition) | T | History of every status change |
| [`outbox_event`](data-model/15-shared-infrastructure.md#outbox_event) | T | Domain events waiting to be published |
| [`timer`](data-model/15-shared-infrastructure.md#timer) | T | Event to be sent at a set time |
| [`idempotency_record`](data-model/15-shared-infrastructure.md#idempotency_record) | T | Stored answer for a repeated request |
| [`example_record`](data-model/15-shared-infrastructure.md#example_record) | T | Record that belongs to the example data |
| [`rate_limit`](data-model/15-shared-infrastructure.md#rate_limit) | G | Attempts per key and time window |
| [`import_job`](data-model/15-shared-infrastructure.md#import_job) | T | Import of records from a file |
| [`import_job_row`](data-model/15-shared-infrastructure.md#import_job_row) | T | Append-only known or refused row of an import, for its report |
| [`data_export`](data-model/15-shared-infrastructure.md#data_export) | T | Export of a tenant or one customer |

Links written as `subject_type` and `subject_id`, or `entity_type` and `entity_id`, can point at several tables, so a foreign key cannot check them. The command that writes one must load the subject through the tenant-scoped connection first.

## Invariants

1. Every reference between tenant-owned rows stays inside one tenant.
2. Document totals equal the sum of their lines, and lines are frozen once the document is issued.
3. Allocations of a payment never exceed its amount, and refunds never exceed what was captured.
4. An employee, or a resource of capacity one, is never double-booked.
5. `stock_level.on_hand` equals the sum of its movements.
6. Every status change has exactly one `state_transition` row and one `outbox_event`.
7. Every AI-initiated change can be traced to an `ai_run`, and to an approval where one was required.

## Storage

| Data | Store |
|---|---|
| Tables in this document | PostgreSQL, the single source of truth |
| Embeddings | `pgvector` in the same database, so tenant isolation applies to search too.  |
| Files, recordings, transcripts | S3-compatible object storage |
| Events and timers | `outbox_event` and `timer`, read by the worker |
| Reporting | A `reporting` schema in the same database. Reports read the main database until the [sign](tech-stack.md#not-now) for a replica |

## Retention

Rows that hold personal data or free text are deleted after a fixed period. The cleaning of [MVP-B5](milestones/mvp/backend.md#mvp-b5-status-changes) deletes them, from the story that creates the table. Periods of other tables are in their stories.

| Table | Kept | From |
|---|---|---|
| `conversation`, `message` | 3 years after the last message. A conversation of a visitor without a customer: 1 year after it is closed | PILOT-B1 |
| `ai_tool_call` | 90 days after its run. `ai_run` with its cost stays | PILOT-B3 |
| `audit_log` | 2 years | V1-B5 |
| `state_transition` | As long as its record. `customerAnonymise` empties `reason` on the records of the customer | MVP-B5, V1-B6 |
| `position_ping` | 30 days | The story that adds positions |
| Received emails in S3 without a company | 30 days | PILOT-B8 |

Backups keep deleted rows for their own period, as in [V1-B6](milestones/v1.0/backend.md#v1-b6-export-and-deletion).

## From the prototype

| Prototype | Target |
|---|---|
| `Tenant` | `tenant`, `subscription`, `tenant_branding`, `ai_agent` |
| `User` | `app_user`, `auth_identity`, `membership`, `employee` |
| `Customer` | `customer`, `customer_contact`, `customer_address`, `customer_account` |
| `Lead` | `lead`, `lead_source`, with `stage_id` |
| `Job` | `sales_order`, `order_line`, `appointment`, `appointment_assignment` |
| `Job.amount` (float) | Order, invoice and payment amounts in minor units |
| `ChatSession`, `ChatMessage` | `conversation`, `message`, `ai_run`, `handoff` |
| `KnowledgeDocument` | `knowledge_document`, `knowledge_document_version`, `knowledge_chunk` |
| `Integration.connected` | `integration_provider`, `integration_connection` |
| `PasswordResetToken` | `auth_token` |
