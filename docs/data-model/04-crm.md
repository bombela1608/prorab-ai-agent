# CRM

[Data model](../data-model.md), section 4. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## customer

Person or company being served. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | `'person'` | One of `person`, `company` |
| `display_name` | text | no | — | — |
| `owner_membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `preferred_channel` | text | yes | — | One of `email`, `sms`, `phone`, `whatsapp`, `facebook` |
| `locale` | text | yes | — | — |
| `custom` | jsonb | no | `'{}'` | — |
| `merged_into_id` | uuid | yes | — | → [`customer`](04-crm.md#customer) |
| `anonymised_at` | timestamptz | yes | — | — |
| `archived_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `display_name`).

**Added in PILOT-B8.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `link_version` | integer | no | `1` | Raised to end the unsubscribe links of this customer. See [PILOT-B4](../milestones/pilot/backend.md#pilot-b4-quotes) |

## customer_contact

Ways to reach them, and people inside a company. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `name` | text | yes | — | — |
| `kind` | text | no | — | One of `phone`, `email`, `messenger` |
| `value` | text | no | — | As entered |
| `value_normalized` | text | no | — | E.164 or lower case |
| `is_primary` | boolean | no | `false` | — |
| `bounced_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `customer_id`, `kind`, `value_normalized`); index (`tenant_id`, `kind`, `value_normalized`); unique (`tenant_id`, `customer_id`, `kind`) where `is_primary`.

## customer_address

Saved addresses. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `label` | text | yes | — | — |
| `address` | jsonb | no | — | — |
| `geo` | point | yes | — | — |
| `access_notes` | text | yes | — | Gate code, floor |
| `archived_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `customer_id`).

## consent

Permission to contact, record or process. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `purpose` | text | no | — | One of `service`, `reminder`, `marketing`, `recording`, `location` |
| `channel` | text | yes | — | One of `email`, `sms`, `phone`, `whatsapp`, `facebook`, `push` |
| `granted_at` | timestamptz | yes | — | — |
| `withdrawn_at` | timestamptz | yes | — | — |
| `evidence` | text | no | — | How consent was given |

Rules: index (`tenant_id`, `customer_id`, `purpose`, `channel`).

**Added when needed.** Purpose `marketing` is used.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `source_id` | uuid | yes | — | → [`lead_source`](04-crm.md#lead_source) |

## lead_source

Where demand comes from, limited by plan. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `web_form`, `chat`, `phone`, `email`, `social`, `marketplace`, `ads`, `manual` |
| `name` | text | no | — | — |
| `active` | boolean | no | `true` | — |

Rules: unique (`tenant_id`, `name`).

## pipeline

Tenant-defined stages. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `is_default` | boolean | no | `false` | — |

Rules: unique (`tenant_id`, `name`); unique (`tenant_id`) where `is_default`.

## pipeline_stage

Tenant-defined stages. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `pipeline_id` | uuid | no | — | → [`pipeline`](04-crm.md#pipeline) |
| `name` | text | no | — | — |
| `position` | integer | no | — | — |
| `lead_status` | text | no | — | One of `new`, `contacted`, `qualified`, `quoted`, `won`, `lost`, `disqualified`. Status of `lead` |
| `sla_minutes` | integer | yes | — | — |

Rules: `unique (tenant_id, pipeline_id, position) deferrable initially deferred`; unique (`tenant_id`, `pipeline_id`, `name`).

## lead

A possible sale. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `customer_id` | uuid | yes | — | → [`customer`](04-crm.md#customer) |
| `source_id` | uuid | no | — | → [`lead_source`](04-crm.md#lead_source) |
| `stage_id` | uuid | no | — | → [`pipeline_stage`](04-crm.md#pipeline_stage) |
| `status` | text | no | `'new'` | State of the [workflow](../state-machines.md#lead): `new`, `contacted`, `qualified`, `quoted`, `won`, `lost`, `disqualified` |
| `contact_name` | text | yes | — | — |
| `contact_phone` | text | yes | — | E.164 |
| `contact_email` | text | yes | — | — |
| `need` | text | yes | — | — |
| `estimated_value` | money | yes | — | Minor units |
| `currency` | char(3) | no | — | — |
| `owner_membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `first_response_due_at` | timestamptz | yes | — | — |
| `lost_reason` | text | yes | — | — |
| `duplicate_of_id` | uuid | yes | — | → [`lead`](04-crm.md#lead) |
| `custom` | jsonb | no | `'{}'` | — |

Rules: index (`tenant_id`, `status`, `stage_id`); index (`tenant_id`, `customer_id`); check `status <> 'lost' or lost_reason is not null`.

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `score` | integer | yes | — | — |
| `close_probability` | numeric(7,4) | yes | — | — |
| `scored_at` | timestamptz | yes | — | — |

**Added in PILOT-B1.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `conversation_id` | uuid | yes | — | → [`conversation`](11-conversations-and-ai.md#conversation) |

Rules: unique (`tenant_id`, `conversation_id`) where `conversation_id is not null`.

**Added in PILOT-F7 (#562).**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `last_activity_at` | timestamptz | no | `now()` | The last change of the lead or of its status, note or task added, task done, or message in its conversation. |

Rules: index (`tenant_id`, `last_activity_at`).

## task

A to-do linked to anything. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `subject_type` | text | yes | — | Table name of the record |
| `subject_id` | uuid | yes | — | Checked by the command, no foreign key |
| `title` | text | no | — | — |
| `assignee_membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `due_at` | timestamptz | yes | — | — |
| `done_at` | timestamptz | yes | — | — |
| `created_by_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `created_by_id` | uuid | yes | — | — |
| `dedup_key` | text | yes | — | The cause of a task that the system makes, so each cause gives one task |

Rules: index (`tenant_id`, `assignee_membership_id`, `done_at`, `due_at`); index (`tenant_id`, `subject_type`, `subject_id`); unique (`tenant_id`, `dedup_key`).

## note

Free text on a record. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `subject_type` | text | no | — | Table name of the record |
| `subject_id` | uuid | no | — | No foreign key. The command checks the record and the permissions of its type, as in [subjects](../api/README.md#graphql-conventions) |
| `author_membership_id` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |
| `body` | text | no | — | — |

Rules: index (`tenant_id`, `subject_type`, `subject_id`).

## tag

Labels. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `color` | text | yes | — | — |

Rules: unique (`tenant_id`, `name`).

## tagging

Labels. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `tag_id` | uuid | no | — | → [`tag`](04-crm.md#tag) |
| `subject_type` | text | no | — | Table name of the record |
| `subject_id` | uuid | no | — | Checked by the command, no foreign key |

Rules: unique (`tenant_id`, `tag_id`, `subject_type`, `subject_id`); index (`tenant_id`, `subject_type`, `subject_id`).
