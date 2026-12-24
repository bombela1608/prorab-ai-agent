# Automation and integrations

[Data model](../data-model.md), section 12. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## workflow

A named automation. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `enabled` | boolean | no | `false` | — |
| `draft` | jsonb | yes | — | — |
| `current_version_id` | uuid | yes | — | → [`workflow_version`](12-automation-and-integrations.md#workflow_version) |
| `template_key` | text | yes | — | — |
| `hook_key_hash` | text | yes | — | — |

Rules: unique (`tenant_id`, `name`); unique across the platform (`hook_key_hash`).

## workflow_version

Immutable definition. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `workflow_id` | uuid | no | — | → [`workflow`](12-automation-and-integrations.md#workflow) |
| `version_no` | integer | no | — | — |
| `trigger` | jsonb | no | — | — |
| `graph` | jsonb | no | — | — |
| `published_by` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: unique (`tenant_id`, `workflow_id`, `version_no`).

## workflow_run

One execution. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `workflow_version_id` | uuid | no | — | → [`workflow_version`](12-automation-and-integrations.md#workflow_version) |
| `trigger_event_id` | uuid | no | — | — |
| `parent_run_id` | uuid | yes | — | → [`workflow_run`](12-automation-and-integrations.md#workflow_run) |
| `depth` | integer | no | `0` | — |
| `status` | text | no | `'queued'` | State of the [workflow](../state-machines.md#workflow-run): `queued`, `running`, `succeeded`, `waiting`, `failed`, `awaiting_approval`, `cancelled` |
| `current_node_id` | text | yes | — | — |
| `resume_at` | timestamptz | yes | — | — |
| `context` | jsonb | no | `'{}'` | — |
| `finished_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `workflow_version_id`, `trigger_event_id`); index (`tenant_id`, `status`, `resume_at`); check `depth between 0 and 5`.

## workflow_step_run

One step of it. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `run_id` | uuid | no | — | → [`workflow_run`](12-automation-and-integrations.md#workflow_run) |
| `node_id` | text | no | — | — |
| `attempt` | integer | no | `1` | — |
| `input` | jsonb | yes | — | — |
| `output` | jsonb | yes | — | — |
| `error` | text | yes | — | — |
| `started_at` | timestamptz | no | — | — |
| `finished_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `run_id`, `node_id`, `attempt`).

## approval_request

Human decision before a risky action. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `subject_type` | text | no | — | Table name of the record |
| `subject_id` | uuid | no | — | Checked by the command, no foreign key |
| `action` | text | no | — | — |
| `summary` | text | no | — | — |
| `payload` | jsonb | no | `'{}'` | — |
| `ai_run_id` | uuid | yes | — | → [`ai_run`](11-conversations-and-ai.md#ai_run) |
| `requested_by_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `requested_by_id` | uuid | yes | — | — |
| `decision` | text | yes | — | One of `approved`, `rejected` |
| `decided_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `decided_at` | timestamptz | yes | — | — |
| `comment` | text | yes | — | — |
| `expires_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `subject_type`, `subject_id`, `action`) where `decision is null`; index (`tenant_id`, `decision`, `expires_at`).

## integration_provider

Catalog of connectors. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `key` | text | no | — | — |
| `name` | text | no | — | — |
| `category` | text | no | — | One of `crm`, `finance`, `ecommerce`, `communication`, `erp`, `ads`, `banking` |
| `auth_kind` | text | no | — | One of `oauth2`, `api_key`, `connect` |
| `is_native` | boolean | no | `true` | — |
| `capabilities` | jsonb | no | `'{}'` | — |

Rules: unique across the platform (`key`).

## integration_connection

A tenant's link to a provider. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `provider_id` | uuid | no | — | → [`integration_provider`](12-automation-and-integrations.md#integration_provider) |
| `status` | text | no | `'authorizing'` | State of the [workflow](../state-machines.md#integration-connection): `authorizing`, `connected`, `disconnected`, `degraded`, `needs_reauth` |
| `external_account_id` | text | yes | — | — |
| `account_name` | text | yes | — | — |
| `credential_ref` | text | yes | — | — |
| `scopes` | text[] | no | `'{}'` | — |
| `settings` | jsonb | no | `'{}'` | For Stripe also the list of what is missing |
| `connected_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `last_sync_at` | timestamptz | yes | — | — |
| `last_error` | text | yes | — | — |

Rules: unique (`provider_id`, `external_account_id`) where `status <> 'disconnected'`, across companies, because a message of the provider names the account and so one company; index (`tenant_id`, `status`).

**Added in V1-B3.** QuickBooks and Slack are enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `webhook_secret_ref` | text | yes | — | — |
| `token_expires_at` | timestamptz | yes | — | — |

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `pull_cursor` | text | yes | — | — |

**Added when needed.** Stock and product owner are stored in `settings`.

**Added when needed.** ERP mapping is stored in `settings`.

## external_ref

Our record's identity in another system. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | no | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection) |
| `entity_type` | text | no | — | — |
| `entity_id` | uuid | no | — | — |
| `external_id` | text | no | — | — |
| `sync_hash` | text | yes | — | — |
| `synced_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `connection_id`, `entity_type`, `external_id`); unique (`tenant_id`, `connection_id`, `entity_type`, `entity_id`).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `remote_updated_at` | timestamptz | yes | — | — |

**Added when needed.** New entity type: catalog item.

**Added when needed.** New entity types: purchase order and stock level.

## sync_item

Record that has to be sent to another system. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | no | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection) |
| `entity_type` | text | no | — | Table name of the record |
| `entity_id` | uuid | no | — | — |
| `state` | text | no | `'waiting'` | One of `waiting`, `blocked`, `done`. `blocked` waits for a person |
| `reason` | text | yes | — | Why it is blocked |
| `candidates` | jsonb | no | `'[]'` | Records of the other system that could be meant |
| `attempts` | integer | no | `0` | — |
| `next_attempt_at` | timestamptz | yes | — | — |
| `claimed_until` | timestamptz | yes | — | — |
| `occurred_at` | timestamptz | no | — | Time of the change. Decides the order |

Rules: unique (`tenant_id`, `connection_id`, `entity_type`, `entity_id`); index (`tenant_id`, `connection_id`, `state`, `occurred_at`); check `state <> 'blocked' or reason is not null`.

## sync_log

One synced or failed record. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | no | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection) |
| `direction` | text | no | — | One of `push`, `pull` |
| `entity_type` | text | no | — | — |
| `entity_id` | uuid | yes | — | — |
| `external_id` | text | yes | — | — |
| `outcome` | text | no | — | One of `ok`, `retry`, `failed`, `skipped` |
| `error` | text | yes | — | — |
| `attempt` | integer | no | `1` | — |

Rules: index (`tenant_id`, `connection_id`, `created_at`); index (`tenant_id`, `outcome`).

## field_mapping

Which field matches which, and who owns it. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | no | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection) |
| `entity_type` | text | no | — | — |
| `local_field` | text | no | — | — |
| `remote_field` | text | no | — | — |
| `owner` | text | no | — | One of `platform`, `external` |

Rules: unique (`tenant_id`, `connection_id`, `entity_type`, `local_field`).

## reconciliation_report

Daily comparison with an external system. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | no | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection) |
| `report_date` | date | no | — | — |
| `checked` | integer | no | — | — |
| `different` | integer | no | — | — |
| `differences` | jsonb | no | — | — |

Rules: unique (`tenant_id`, `connection_id`, `report_date`).

## webhook_endpoint

Outgoing webhooks. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `url` | text | no | — | — |
| `secret_ref` | text | no | — | — |
| `event_types` | text[] | no | — | — |
| `enabled` | boolean | no | `true` | — |
| `failing_since` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `url`).

## webhook_delivery

Outgoing webhooks. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `endpoint_id` | uuid | no | — | → [`webhook_endpoint`](12-automation-and-integrations.md#webhook_endpoint) |
| `event_id` | uuid | no | — | — |
| `event_type` | text | no | — | — |
| `attempt` | integer | no | `0` | — |
| `response_code` | integer | yes | — | — |
| `error` | text | yes | — | — |
| `next_attempt_at` | timestamptz | yes | — | — |
| `delivered_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `endpoint_id`, `event_id`); index (`tenant_id`, `next_attempt_at`).

## inbound_event

Incoming webhooks, deduplicated. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | yes | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection) |
| `source` | text | no | — | — |
| `provider_event_id` | text | no | — | — |
| `payload` | jsonb | no | — | — |
| `processed_at` | timestamptz | yes | — | — |
| `error` | text | yes | — | — |

Rules: unique (`tenant_id`, `source`, `provider_event_id`); index (`tenant_id`, `processed_at`).

## notification

Push, SMS, email or in-app notice. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `recipient_type` | text | no | — | One of `membership`, `customer` |
| `recipient_id` | uuid | no | — | — |
| `topic` | text | no | — | — |
| `channel` | text | no | — | One of `in_app`, `email`, `sms`, `push` |
| `template` | text | no | — | — |
| `payload` | jsonb | no | `'{}'` | — |
| `subject_type` | text | yes | — | Table name of the record |
| `subject_id` | uuid | yes | — | Checked by the command, no foreign key |
| `dedup_key` | text | no | — | — |
| `send_after` | timestamptz | yes | — | End of the quiet hours |
| `sending_at` | timestamptz | yes | — | Set before the call to the provider |
| `sent_at` | timestamptz | yes | — | — |
| `failed_at` | timestamptz | yes | — | — |
| `error` | text | yes | — | Why it was not sent or not delivered |
| `attempts` | integer | no | `0` | Failed sends so far |
| `read_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `dedup_key`, `recipient_id`, `channel`); index (`tenant_id`, `recipient_id`, `created_at`); index (`tenant_id`, `send_after`) where `channel = 'email' and sent_at is null and failed_at is null`.

**PILOT-B8** enables the channel `sms` for customers.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `provider_ref` | text | yes | — | — |

**Added when needed.** Channel `push` is enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `device_id` | uuid | yes | — | → [`device`](02-identity-and-access.md#device) |

## notification_preference

Channels chosen per topic. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `customer_id` | uuid | yes | — | → [`customer`](04-crm.md#customer) |
| `topic` | text | no | — | — |
| `channels` | text[] | no | — | — |

Rules: unique (`tenant_id`, `membership_id`, `topic`) where `membership_id is not null`; unique (`tenant_id`, `customer_id`, `topic`) where `customer_id is not null`; check `num_nonnulls(membership_id, customer_id) = 1`.

## message_template

Approved template for messengers. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `channel_kind` | text | no | — | One of `whatsapp`, `facebook`, `sms` |
| `name` | text | no | — | — |
| `locale` | text | no | — | — |
| `body` | text | no | — | — |
| `approval_state` | text | no | `'draft'` | One of `draft`, `pending`, `approved`, `rejected` |
| `provider_ref` | text | yes | — | — |
| `reject_reason` | text | yes | — | — |

Rules: unique (`tenant_id`, `channel_kind`, `name`, `locale`).
