# Data model

Related: [workflows](state-machines.md) defines every `status` column marked **FSM**; [multi-tenancy](multi-tenancy.md) defines how `tenant_id` is enforced; [api](api/README.md) exposes it.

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
| Common columns | `created_at`, `updated_at`, and `version int` for optimistic locking on rows that staff edit. Not repeated below. |
| Deletion | Master data is archived with `archived_at`. Financial documents are never deleted, only voided or credited. Personal data is erased by anonymising the row. |
| Status | A `status` column changes only through a transition defined in [state-machines.md](state-machines.md). |
| Custom fields | `custom jsonb` on `customer`, `lead`, `sales_order` and `catalog_item`, validated against `custom_field_definition`. |

Scope markers used in the tables: **G** is global platform data, **T** is tenant-owned data. Only key columns are listed.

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

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `tenant` | G | A company using the platform | `slug` unique, `legal_name`, `industry`, `status` **FSM**, `country`, `time_zone`, `currency`, `locale` |
| `tenant_placement` | G | Where the tenant's data lives | `tenant_id`, `tier` (shared, dedicated), `region`, `database_key` |
| `placement_move` | G | Move between shared and dedicated | `tenant_id`, `target_tier`, `phase`, `checks jsonb`, `switched_at` |
| `tenant_job_step` | G | Progress of creating or deleting a tenant | `x` |
| `contract` | G | Signed Enterprise or pilot contract | `tenant_id`, `reference`, `starts_on`, `ends_on`, `uptime_target` |
| `tenant_domain` | G | Hostnames that resolve to the tenant | `hostname` unique, `tenant_id`, `kind` (subdomain, custom), `verified_at` |
| `tenant_branding` | T | White-label look | `display_name`, `logo_file_id`, `colors jsonb`, `email_sender` |
| `email_domain` | T | Own sender domain | `domain`, `records jsonb`, `verified_at` |
| `tenant_setting` | T | Business rules a tenant can tune | `key`, `value jsonb`, unique `(tenant_id, key)` |
| `plan` | G | Basic, Professional, Enterprise | `code`, `version`, `price_monthly`, `price_yearly` |
| `plan_entitlement` | G | What a plan allows | `plan_id`, `feature_key`, `limit_value` (null is unlimited) |
| `subscription` | T | The tenant's commercial agreement | `plan_id`, `status` **FSM**, `trial_ends_at`, `period_start`, `period_end`, `provider_ref` |
| `entitlement_override` | T | Contract exceptions and paid add-ons | `feature_key`, `limit_value`, `expires_at` |
| `usage_counter` | T | Metered use per billing period | `feature_key`, `period_start`, `used`, unique `(tenant_id, feature_key, period_start)` |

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

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `app_user` | G | A staff member's login, shared by all their companies | `email` unique, `full_name`, `phone`, `mfa_enrolled_at` |
| `auth_identity` | G | A way to sign in | `user_id`, `provider` (password, google, microsoft, oidc), `subject`, `secret_hash` |
| `auth_factor` | G | Second factors and passkeys of a staff login | `x` |
| `auth_challenge` | G | Short-lived step of a sign-in | `x` |
| `terms_acceptance` | G | Proof of accepted legal documents | `x` |
| `account_message` | G | Email sent to a login, outside any company | `x` |
| `auth_token` | G | One-time tokens: reset, verification, magic link | `token_hash`, `purpose`, `subject_type`, `subject_id`, `tenant_id` (null for staff), `expires_at`, `used_at` |
| `user_session` | G | Signed-in device of a staff member or customer | `token_hash`, `subject_type`, `subject_id`, `tenant_id` (null for staff), `last_seen_at`, `ended_at` |
| `membership` | T | A user's place in one tenant | `user_id`, `role_id`, `status` **FSM**, unique `(tenant_id, user_id)` |
| `membership_location` | T | Optional limit to some locations | `membership_id`, `location_id` |
| `role` | T | System or tenant-defined role | `key`, `name`, `is_system` |
| `role_permission` | T | Permissions of a role | `role_id`, `permission` (for example `invoice.issue`), `scope` (all, location, own) |
| `sso_connection` | T | Corporate sign-in | `protocol`, `issuer`, `client_id`, `secret_ref`, `enforced` |
| `api_key` | T | Machine access | `key_hash`, `permissions`, `expires_at`, `last_used_at` |
| `customer_account` | T | Client portal login | `customer_id`, `email`, `secret_hash`, `email_verified_at`, unique `(tenant_id, email)` |
| `device` | T | Phone that receives push messages | `membership_id` or `customer_id`, `platform`, `push_token`, `app_version` |
| `support_access_grant` | T | Time-limited access for platform support | `granted_by`, `reason`, `level`, `expires_at`, `revoked_at` |
| `audit_log` | T | Append-only record of sensitive actions | `actor_type`, `actor_id`, `action`, `entity_type`, `entity_id`, `before`, `after`, `ip` |
| `log_stream` | T | Export of the audit log to the tenant's tools | `destination`, `url`, `secret_ref`, `active` |
| `platform_audit_log` | G | Actions by platform operators | `operator_id`, `action`, `tenant_id`, `reason` |

Tokens, API keys and passwords are stored only as hashes.

## 3. Organisation and HR

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `location` | T | Branch, shop, restaurant or workshop | `name`, `address jsonb`, `geo`, `time_zone`, `business_hours jsonb` |
| `department` | T | Division used for filtering and budgets | `name`, `location_id`, `parent_id` |
| `employee` | T | Anyone who does work, with or without a login | `membership_id` nullable, `full_name`, `position`, `department_id`, `hired_on`, `left_on`, `cost_rate` |
| `skill`, `employee_skill` | T | Who can do what | `skill.name`; `employee_id`, `skill_id`, `certified_until` |
| `shift` | T | Planned working time | `employee_id`, `location_id`, `starts_at`, `ends_at` |
| `time_off` | T | Absence that blocks scheduling | `employee_id`, `kind`, `starts_at`, `ends_at`, `approved_by` |
| `time_entry` | T | Actual time worked | `employee_id`, `appointment_id` or `production_step_id`, `started_at`, `ended_at` |
| `shift_template` | T | Reusable shift pattern | `name`, `location_id`, `pattern jsonb` |
| `shift_swap` | T | Request to exchange a shift | `shift_id`, `from_employee_id`, `to_employee_id`, `approved_by` |
| `timesheet` | T | Approved time of one employee for a period | `employee_id`, `period`, `total_minutes`, `overtime_minutes`, `approved_by` |
| `vacancy`, `candidate` | T | Hiring | `title`, `location_id`, `closed_at`; `vacancy_id`, `full_name`, `stage` |

Work is assigned to an `employee`, not to a login. A workshop can plan people who never sign in, and history survives when a membership is removed.

## 4. CRM

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `customer` | T | Person or company being served | `kind` (person, company), `display_name`, `owner_membership_id`, `preferred_channel`, `locale`, `custom` |
| `customer_contact` | T | Ways to reach them, and people inside a company | `customer_id`, `name`, `kind` (phone, email, messenger), `value_normalized`, `is_primary` |
| `customer_address` | T | Saved addresses | `customer_id`, `label`, `address jsonb`, `geo`, `access_notes` |
| `consent` | T | Permission to contact, record or process | `customer_id`, `purpose`, `channel`, `granted_at`, `withdrawn_at`, `evidence` |
| `lead_source` | T | Where demand comes from, limited by plan | `kind` (web form, chat, phone, email, social, marketplace, ads), `name`, `channel_account_id` |
| `pipeline`, `pipeline_stage` | T | Tenant-defined stages | `pipeline.name`; `pipeline_id`, `name`, `position`, `lead_status`, `sla_minutes` |
| `lead` | T | A possible sale | `customer_id` nullable, `source_id`, `stage_id`, `status` **FSM**, `contact_name`, `contact_phone`, `contact_email`, `need`, `estimated_value`, `score`, `close_probability`, `owner_membership_id`, `lost_reason`, `custom` |
| `task` | T | A to-do linked to anything | `subject_type`, `subject_id`, `assignee_membership_id`, `title`, `due_at`, `done_at`, `created_by_type` |
| `note` | T | Free text on a record | `subject_type`, `subject_id`, `author_id`, `body` |
| `tag`, `tagging` | T | Labels | `tag.name`; `tag_id`, `subject_type`, `subject_id` |

`pipeline_stage.lead_status` ties each custom stage to one fixed lead status. Tenants can rename and add stages freely, while reports, automations and AI rely on the fixed status.

A lead may exist before its customer. When it is qualified, the platform matches normalized phone and email within the tenant, then links an existing customer or creates one.

## 5. Catalog

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `catalog_category` | T | Grouping | `name`, `parent_id` |
| `catalog_item` | T | Anything sold or consumed | `kind` (service, product, material, bundle), `sku`, `name`, `unit`, `duration_minutes`, `track_stock`, `tax_category`, `custom` |
| `bundle_component` | T | Contents of a bundle | `bundle_item_id`, `component_item_id`, `quantity` |
| `price_list`, `price` | T | Prices by segment, location or period | `price_list.currency`, `valid_from`, `valid_to`; `price_list_id`, `catalog_item_id`, `amount`, `min_quantity` |
| `service_requirement` | T | What a service needs | `catalog_item_id`, `skill_id` or `resource_kind`, `quantity` |
| `service_area` | T | Where a location serves | `location_id`, `postal_codes` or `polygon`, `travel_fee` |
| `tax_rate` | T | Tax by jurisdiction | `jurisdiction`, `tax_category`, `rate`, `valid_from` |

Quote, order and invoice lines copy the description, price and tax rate when they are created. Later catalog changes never alter past documents.

## 6. Orders and scheduling

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `quote` | T | A priced offer, one row per revision | `number`, `revision`, `lead_id`, `customer_id`, `status` **FSM**, `valid_until`, `total`, `currency`, `supersedes_id`, `created_by_type` |
| `quote_line` | T | Line of an offer | `quote_id`, `catalog_item_id`, `description`, `quantity`, `unit_price`, `discount`, `tax_rate` |
| `sales_order` | T | The agreed commitment to a customer | `number`, `customer_id`, `location_id`, `lead_id`, `quote_id`, `source_id`, `status` **FSM**, `hold_reason`, `cancel_reason`, `requested_window`, `total`, `currency`, `custom` |
| `order_line` | T | What was ordered | `order_id`, `catalog_item_id`, `description`, `quantity`, `unit_price`, `discount`, `tax_rate`, `fulfilment` (appointment, delivery, pickup, production), `fulfilled_quantity` |
| `appointment` | T | Work, visit or reservation at a set time | `order_id` nullable, `kind` (on_site, on_premises, remote, reservation), `status` **FSM**, `starts_at`, `ends_at`, `hold_expires_at`, `address_id`, `location_id`, `follow_up_of_id` |
| `appointment_assignment` | T | Who does it | `appointment_id`, `employee_id`, `is_lead` |
| `resource` | T | Vehicle, room, table, chair or workstation | `kind`, `name`, `location_id`, `capacity` |
| `appointment_resource` | T | What it occupies | `appointment_id`, `resource_id`, `quantity` |
| `checklist_template`, `checklist_result` | T | Proof of completed work | `items jsonb`; `appointment_id`, `answers jsonb`, `signed_by` |
| `delivery` | T | Shipment or courier drop | `order_id`, `address_id`, `status` **FSM**, `window_start`, `window_end`, `carrier`, `tracking_ref` |
| `delivery_line` | T | What is in the delivery | `delivery_id`, `order_line_id`, `quantity` |
| `delivery_zone` | T | Area served by own couriers | `location_id`, `postal_codes`, `fee`, `minimum_order`, `windows jsonb` |

Two people cannot be promised the same slot: overlapping assignments are blocked by a PostgreSQL exclusion constraint on employee and time range, with the same rule for resources of capacity one. Because exclusion constraints cannot look at another table, the time range and an `is_blocking` flag are copied to the assignment rows in the same transaction as the appointment.

`delivery.status` follows the same automaton as an appointment, as explained in [the appointment section](state-machines.md#appointment).

## 7. Finance

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `invoice` | T | Request for payment | `number`, `customer_id`, `order_id` nullable, `kind` (deposit, final, standalone), `status` **FSM**, `issued_at`, `due_at`, `total`, `currency` |
| `invoice_line` | T | Line of an invoice | `invoice_id`, `order_line_id`, `description`, `quantity`, `unit_price`, `tax_rate` |
| `credit_note` | T | Reduces an issued invoice | `number`, `invoice_id`, `amount`, `reason` |
| `payment` | T | Money received or attempted | `customer_id`, `method` (card, wallet, cash, check, bank), `status` **FSM**, `amount`, `currency`, `collected_by_employee_id`, `provider`, `provider_ref`, `idempotency_key` |
| `payment_allocation` | T | Payment applied to an invoice | `payment_id`, `invoice_id`, `amount` |
| `refund` | T | Money returned | `payment_id`, `invoice_id`, `amount`, `reason`, `provider_ref`, `settled_at`, `failed_at` |
| `receipt` | T | Digital receipt | `payment_id`, `file_id`, `sent_to` |
| `expense` | T | Money spent | `supplier_id`, `category_id`, `order_id`, `department_id`, `amount`, `incurred_on`, `approved_by` |
| `finance_category` | T | Income and expense categories | `kind`, `name`, `external_account_code` |
| `budget`, `budget_line` | T | Plan to compare with actuals | `period`, `department_id`; `budget_id`, `category_id`, `amount` |
| `bank_account`, `bank_transaction` | T | Imported bank activity | `connection_id`, `masked_number`; `account_id`, `booked_on`, `amount`, `matched_type`, `matched_id` |

Invoice balance is `total − credit notes − allocated payments + settled refunds and chargebacks`. "Overdue" is derived from a positive balance and a past `due_at`; it is not a status. Card data never reaches the platform, only the payment provider's references.

## 8. Inventory and procurement

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `warehouse` | T | A place holding stock, including a van | `location_id`, `name`, `kind` (building, vehicle) |
| `stock_level` | T | Current balance, derived from movements | `warehouse_id`, `catalog_item_id`, `on_hand`, `reserved`, `reorder_point`, `reorder_quantity` |
| `stock_movement` | T | Append-only change of stock | `warehouse_id`, `catalog_item_id`, `quantity` signed, `reason` (receipt, sale, consumption, output, transfer, defect, return, adjustment), `source_type`, `source_id`, `unit_cost` |
| `stock_reservation` | T | Stock promised to an order | `order_line_id` or `production_order_id`, `warehouse_id`, `catalog_item_id`, `quantity`, `released_at` |
| `stock_count`, `stock_count_line` | T | Inventory inspection | `warehouse_id`, `started_at`, `posted_at`; `catalog_item_id`, `expected`, `counted` |
| `supplier` | T | Vendor | `name`, `contacts jsonb`, `payment_terms` |
| `supplier_item` | T | What a vendor sells | `supplier_id`, `catalog_item_id`, `supplier_sku`, `unit_cost`, `lead_time_days` |
| `purchase_order` | T | Order to a supplier | `number`, `supplier_id`, `warehouse_id`, `status` **FSM**, `expected_on`, `total`, `created_by_type` |
| `purchase_order_line` | T | Line of that order | `purchase_order_id`, `catalog_item_id`, `quantity`, `received_quantity`, `unit_cost` |
| `goods_receipt`, `goods_receipt_line` | T | What actually arrived | `purchase_order_id`, `received_at`; `purchase_order_line_id`, `accepted`, `rejected` |

`stock_movement` is the source of truth. `stock_level` is updated in the same transaction and can be rebuilt from movements.

## 9. Production

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `bill_of_materials`, `bom_line` | T | Recipe for a product | `catalog_item_id`, `version`, `output_quantity`; `material_item_id`, `quantity`, `waste_pct` |
| `routing_step` | T | Standard operations of the recipe | `bom_id`, `position`, `name`, `skill_id`, `resource_kind`, `standard_minutes` |
| `production_order` | T | A batch to make | `number`, `order_line_id` nullable, `bom_id`, `status` **FSM**, `quantity`, `due_at`, `good_quantity`, `scrap_quantity` |
| `production_step` | T | Actual operation | `production_order_id`, `routing_step_id`, `employee_id`, `resource_id`, `started_at`, `finished_at`, `deviation_reason` |

Unit cost is derived from material movements, `time_entry` multiplied by `cost_rate`, and allocated expenses.

## 10. Logistics

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `route` | T | One employee's or vehicle's day | `employee_id`, `resource_id`, `service_date`, `optimized_at`, `distance_m`, `duration_s` |
| `route_stop` | T | Ordered stop | `route_id`, `position`, `appointment_id` or `delivery_id`, `eta` |
| `position_ping` | T | GPS position during work | `employee_id`, `geo`, `recorded_at` |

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

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `channel_account` | T | A tenant's number, mailbox, widget or page | `kind` (web, phone, sms, email, whatsapp, facebook), `address`, `public_key`, `allowed_origins`, unique `(kind, address)` across the platform |
| `conversation` | T | One thread with a customer or staff member | `channel_account_id`, `audience` (customer, staff), `customer_id` nullable, `ai_agent_id`, `status` **FSM**, `assignee_membership_id`, `intent`, `summary`, `last_message_at` |
| `message` | T | One utterance | `conversation_id`, `author_type` (customer, staff, ai, system), `author_id`, `body`, `provider_ref`, `delivery_state` |
| `voice_call` | T | Telephony details | `conversation_id`, `direction`, `duration_s`, `recording_file_id`, `transcript_file_id` |
| `handoff` | T | Transfer to a person | `conversation_id`, `reason`, `summary`, `requested_at`, `accepted_by`, `accepted_at` |
| `ai_agent` | T | Configured assistant | `name`, `audience`, `tone`, `operating_hours`, `instructions`, `allowed_tools`, `handoff_threshold`, `enabled` |
| `ai_run` | T | One model execution | `ai_agent_id`, `conversation_id` or `workflow_step_run_id`, `model`, `prompt_version`, `confidence`, `outcome`, `input_tokens`, `output_tokens`, `cost`, `latency_ms` |
| `ai_tool_call` | T | A command AI issued | `ai_run_id`, `tool`, `arguments`, `result`, `approval_request_id` |
| `ai_citation` | T | Evidence behind an answer | `ai_run_id`, `chunk_id`, `score` |
| `ai_feedback` | T | Human rating or correction | `ai_run_id`, `rating`, `correction`, `given_by` |
| `custom_tool` | T | Tenant's own API as an AI tool | `name`, `url`, `input_schema jsonb`, `secret_ref`, `requires_approval` |
| `agent_test_case` | T | Tenant's test for an agent | `ai_agent_id`, `messages jsonb`, `expectation`, `last_passed` |
| `evaluation_run` | T | Result of a test run; platform-wide runs belong to our own test tenant | `ai_agent_id`, `model`, `prompt_version`, `passed`, `total`, `attack_passed`, `attack_total` |
| `knowledge_document` | T | Price list, manual, policy or FAQ | `title`, `audience` (customer, staff), `current_version_id` |
| `knowledge_document_version` | T | One uploaded revision | `document_id`, `file_id`, `status` **FSM**, `checksum`, `error` |
| `knowledge_chunk` | T | Searchable fragment | `version_id`, `position`, `content`, `embedding vector`, `embedding_model` |

`knowledge_document.audience` stops internal documents, such as margins or HR policy, from being retrieved in a customer conversation.

## 12. Automation and integrations

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `workflow` | T | A named automation | `name`, `enabled`, `current_version_id`, `template_key` |
| `workflow_version` | T | Immutable definition | `workflow_id`, `version`, `trigger jsonb`, `graph jsonb`, `published_by` |
| `workflow_run` | T | One execution | `workflow_version_id`, `trigger_event_id`, `status` **FSM**, `resume_at`, `context jsonb`, unique `(workflow_version_id, trigger_event_id)` |
| `workflow_step_run` | T | One step of it | `run_id`, `node_id`, `attempt`, `input`, `output`, `error`, `finished_at` |
| `approval_request` | T | Human decision before a risky action | `subject_type`, `subject_id`, `action`, `requested_by_type`, `decided_by`, `decision`, `expires_at` |
| `integration_provider` | G | Catalog of connectors | `key`, `name`, `category`, `auth_kind`, `is_native` |
| `integration_connection` | T | A tenant's link to a provider | `provider_id`, `status` **FSM**, `credential_ref`, `scopes`, `last_sync_at`, `last_error` |
| `external_ref` | T | Our record's identity in another system | `connection_id`, `entity_type`, `entity_id`, `external_id`, `sync_hash`, unique `(connection_id, entity_type, external_id)` |
| `sync_log` | T | One synced or failed record | `connection_id`, `direction`, `entity_type`, `entity_id`, `outcome`, `error` |
| `field_mapping` | T | Which field matches which, and who owns it | `connection_id`, `local_field`, `remote_field`, `owner` |
| `reconciliation_report` | T | Daily comparison with an external system | `connection_id`, `checked`, `differences jsonb` |
| `webhook_endpoint`, `webhook_delivery` | T | Outgoing webhooks | `url`, `secret_ref`, `event_types`; `endpoint_id`, `event_id`, `attempt`, `response_code` |
| `inbound_event` | T | Incoming webhooks, deduplicated | `connection_id`, `provider_event_id`, `payload`, `processed_at`, unique `(connection_id, provider_event_id)` |
| `notification` | T | Push, SMS, email or in-app notice | `recipient_type`, `recipient_id`, `channel`, `template`, `subject_type`, `subject_id`, `sent_at`, `failed_at` |
| `notification_preference` | T | Channels chosen per topic | `membership_id` or `customer_id`, `topic`, `channels` |
| `message_template` | T | Approved template for messengers | `channel_kind`, `name`, `locale`, `body`, `approval_state` |

Credentials are kept in a secret manager. The database stores only `credential_ref`.

## 13. Marketing

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `segment`, `segment_member` | T | Customer groups | `name`, `rule jsonb`, `refreshed_at`; `segment_id`, `customer_id` |
| `campaign` | T | Ad or messaging campaign | `kind` (ads, email, sms), `provider_ref`, `segment_id`, `starts_at`, `ends_at`, `budget` |
| `campaign_recipient` | T | One person in one campaign | `campaign_id`, `customer_id`, `variant`, `sent_at`, `outcome`, unique `(campaign_id, customer_id)` |
| `campaign_metric` | T | Daily results | `campaign_id`, `day`, `spend`, `impressions`, `clicks` |
| `attribution` | T | Link from demand to its cause | `lead_id`, `campaign_id`, `source_id`, `touch` (first, last), `utm jsonb` |
| `survey`, `survey_response` | T | Feedback and satisfaction | `questions jsonb`; `survey_id`, `order_id`, `customer_id`, `score`, `comment` |

## 14. Analytics and forecasts

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `metric_definition` | G | Shared meaning of each KPI | `key`, `name`, `unit`, `formula`, `direction` |
| `metric_value` | T | KPI per period and dimension | `metric_key`, `period_start`, `grain`, `dimensions jsonb`, `value`, `data_version` |
| `insight` | T | Explanation of a change | `metric_key`, `period`, `drivers jsonb`, `narrative`, `ai_run_id` |
| `forecast`, `forecast_point` | T | Prediction with uncertainty | `metric_key`, `model`, `trained_until`; `forecast_id`, `period_start`, `value`, `low`, `high` |
| `scenario` | T | What-if analysis | `name`, `assumptions jsonb`, `base_forecast_id`, `result jsonb`, `created_by` |
| `anomaly` | T | Detected deviation or risk | `metric_key`, `period`, `expected`, `actual`, `severity`, `status` **FSM**, `owner_membership_id`, `dismiss_reason` |
| `recommendation` | T | Suggested response | `anomaly_id` or `insight_id`, `action`, `expected_effect jsonb`, `applied_run_id` |
| `report` | T | Generated or scheduled report | `definition jsonb`, `schedule`, `last_file_id` |
| `prediction` | T | Probability with reasons | `kind`, `subject_type`, `subject_id`, `probability`, `reasons`, `model_version` |
| `bi_credential` | T | Read-only warehouse access | `name`, `username`, `revoked_at` |

KPIs are computed from operational data outside the request path. `data_version` records which snapshot produced a number, so an old report can be explained later.

## 15. Shared infrastructure

| Entity | Scope | Purpose | Key columns |
|---|---|---|---|
| `file_object` | T | Stored file | `storage_key`, `mime_type`, `size`, `checksum`, `scan_state`, `retention_until` |
| `attachment` | T | File linked to a record | `file_id`, `subject_type`, `subject_id`, `visibility` (internal, customer) |
| `document_sequence` | T | Human-readable numbering | `kind`, `prefix`, `next_value`, unique `(tenant_id, kind)` |
| `custom_field_definition` | T | Tenant-defined fields | `entity_type`, `key`, `type`, `required` |
| `state_transition` | T | History of every status change | `entity_type`, `entity_id`, `from_state`, `event`, `to_state`, `actor_type`, `actor_id`, `reason`, `event_id`, `occurred_at` |
| `outbox_event` | T | Domain events waiting to be published | `event_type`, `entity_type`, `entity_id`, `payload`, `published_at` |
| `timer` | T | Event to be sent at a set time | `entity_type`, `entity_id`, `event`, `fire_at`, `claimed_until` |
| `idempotency_record` | T | Stored answer for a repeated request | `key`, `actor_id`, `request_hash`, `response`, `expires_at`, unique `(tenant_id, actor_id, key)` |
| `import_job` | T | Import of records from a file | `kind`, `file_id`, `mapping jsonb`, `imported`, `rejected`, `report_file_id` |
| `data_export` | T | Export of a tenant or one customer | `scope`, `file_id`, `finished_at`, `expires_at` |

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
| Reporting | A `reporting` schema in the same database, read from a replica |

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
