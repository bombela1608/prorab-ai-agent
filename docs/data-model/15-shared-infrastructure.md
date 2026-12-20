# Shared infrastructure

[Data model](../data-model.md), section 15. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## file_object

Stored file. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `storage_key` | text | no | — | — |
| `name` | text | no | — | — |
| `mime_type` | text | no | — | — |
| `size_bytes` | bigint | no | — | — |
| `checksum` | text | yes | — | — |
| `scan_state` | text | no | `'pending'` | One of `pending`, `clean`, `rejected` |
| `uploaded_by_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `uploaded_by_id` | uuid | yes | — | — |
| `retention_until` | timestamptz | yes | — | — |
| `deleted_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `storage_key`); check `size_bytes >= 0`.

**Added in V1-I4.** `clean` now needs a passed scan.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `scan_ref` | text | yes | — | Result of the malware scan |

## attachment

File linked to a record. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `file_id` | uuid | no | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `subject_type` | text | no | — | Table name of the record |
| `subject_id` | uuid | no | — | No foreign key. The command checks the record and the permissions of its type, as in [subjects](../api/README.md#graphql-conventions) |
| `visibility` | text | no | `'internal'` | One of `internal`, `customer` |
| `added_by_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `added_by_id` | uuid | yes | — | — |

Rules: unique (`tenant_id`, `subject_type`, `subject_id`, `file_id`).

## document_sequence

Human-readable numbering. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `quote`, `sales_order`, `invoice`, `credit_note`, `receipt`, `purchase_order`, `production_order` |
| `prefix` | text | no | — | — |
| `next_value` | bigint | no | `1` | — |

Rules: unique (`tenant_id`, `kind`).

## custom_field_definition

Tenant-defined fields. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `entity_type` | text | no | — | One of `customer`, `lead`, `sales_order`, `catalog_item` |
| `key` | text | no | — | — |
| `label` | text | no | — | — |
| `type` | text | no | — | One of `text`, `number`, `date`, `boolean`, `choice` |
| `options` | text[] | no | `'{}'` | — |
| `required` | boolean | no | `false` | — |
| `position` | integer | no | `0` | — |
| `archived_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `entity_type`, `key`).

## state_transition

History of every status change. Tenant-owned, append-only. The only change is `customerAnonymise`, which empties `reason`, as in [retention](../data-model.md#retention).

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `entity_type` | text | no | — | — |
| `entity_id` | uuid | no | — | — |
| `from_state` | text | yes | — | — |
| `event` | text | no | — | — |
| `to_state` | text | no | — | — |
| `actor_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `actor_id` | uuid | yes | — | — |
| `reason` | text | yes | — | — |
| `event_id` | uuid | no | — | — |
| `occurred_at` | timestamptz | no | — | Time of the action; may be earlier than created_at for offline work |

Rules: unique (`tenant_id`, `event_id`, `entity_type`, `entity_id`); index (`tenant_id`, `entity_type`, `entity_id`, `created_at`).

## outbox_event

Domain events waiting to be published. Tenant-owned. Deleted 30 days after they were handled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `event_type` | text | no | — | machine.event |
| `entity_type` | text | no | — | — |
| `entity_id` | uuid | no | — | — |
| `payload` | jsonb | no | — | — |
| `published_at` | timestamptz | yes | — | — |
| `attempts` | integer | no | `0` | — |
| `next_attempt_at` | timestamptz | yes | — | When the event may be taken again: after an error, or when the hold of the worker that took it ends. Null before it is first taken |
| `claimed_at` | timestamptz | yes | — | When a worker took the event, until its result. With `next_attempt_at` it tells a running job from one that waits for its retry, so a group of jobs can be limited across all workers (#107) |
| `failed_at` | timestamptz | yes | — | Set after the last attempt |
| `last_error` | text | yes | — | — |

Rules: index (`created_at`) where `published_at is null and failed_at is null`.

## timer

Event to be sent at a set time. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `entity_type` | text | no | — | — |
| `entity_id` | uuid | no | — | — |
| `event` | text | no | — | — |
| `fire_at` | timestamptz | no | — | — |
| `claimed_until` | timestamptz | yes | — | — |
| `done_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `entity_type`, `entity_id`, `event`, `fire_at`); index (`fire_at`) where `done_at is null`.

## idempotency_record

Stored answer for a repeated request. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `key` | uuid | no | — | — |
| `actor_id` | text | no | — | — |
| `request_hash` | text | no | — | — |
| `response` | jsonb | yes | — | The first answer. A secret that is shown once is stored as `null`, and a repeat answers `CONFLICT` with `secret_shown` |
| `expires_at` | timestamptz | no | — | — |

Rules: unique (`tenant_id`, `actor_id`, `key`); index (`tenant_id`, `expires_at`).

Commands that return a secret once, such as `apiKeyCreate`, `webhookSecretRenew`, `workflowHookRenew`, `biCredentialCreate` and `scimTokenCreate`, never store the secret here. Tokens, keys and passwords are stored only as hashes, as in [identity and access](../data-model.md#2-identity-and-access).

## import_job

Import of records from a file. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `customer`, `catalog_item`, `order_history` |
| `file_id` | uuid | no | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `mapping` | jsonb | no | — | — |
| `total` | integer | no | `0` | — |
| `processed` | integer | no | `0` | Last row that is done. The import continues after it |
| `imported` | integer | no | `0` | — |
| `known` | integer | no | `0` | Rows whose phone or email belongs to a customer |
| `rejected` | integer | no | `0` | — |
| `report_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `finished_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`) where `finished_at is null`; check `processed = imported + known + rejected and processed <= total`.

## import_job_row

A row of an import that was not imported, for its report. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `job_id` | uuid | no | — | → [`import_job`](15-shared-infrastructure.md#import_job) |
| `line` | integer | no | — | Line of the row in the file, the header being line 1. `0` when the whole file was refused |
| `reason` | text | no | — | `known`, a code of the refused row, such as `phone_invalid`, `failed` for a row that could not be saved, or for line 0 `file_refused`, `too_many` or `failed` (a job closed after it stopped moving) |

Rules: unique (`tenant_id`, `job_id`, `line`). It is written in the transaction that counts its row in `import_job.processed`, so the report names each row once, also after a restart.

## data_export

Export of a tenant or one customer. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `scope` | text | no | — | One of `tenant`, `customer` |
| `customer_id` | uuid | yes | — | → [`customer`](04-crm.md#customer) |
| `requested_by` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |
| `file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `finished_at` | timestamptz | yes | — | — |
| `failed_at` | timestamptz | yes | — | — |
| `expires_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`) where `scope = 'tenant' and finished_at is null and failed_at is null`; check `scope = 'tenant' or customer_id is not null`.

## example_record

Record that belongs to the example data of a new company. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `entity_type` | text | no | — | Table name of the record |
| `entity_id` | uuid | no | — | — |

Rules: unique (`tenant_id`, `entity_type`, `entity_id`).

## rate_limit

Attempts per key and time window. Global. Old rows are deleted by the worker.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `key` | text | no | — | Action and subject, such as `sign-in:ip:203.0.113.7` |
| `window_start` | timestamptz | no | — | Start of the time window |
| `attempts` | integer | no | `0` | Increased in one statement |

Rules: unique across the platform (`key`, `window_start`); index (`window_start`).
