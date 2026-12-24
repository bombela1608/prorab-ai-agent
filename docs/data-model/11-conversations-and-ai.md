# Conversations and AI

[Data model](../data-model.md), section 11. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## channel_account

A tenant's number, mailbox, widget or page. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `web`, `phone`, `sms`, `email`, `whatsapp`, `facebook` |
| `name` | text | no | — | — |
| `address` | text | yes | — | Number, mailbox or page id |
| `public_key` | text | yes | — | Widget only |
| `allowed_origins` | text[] | no | `'{}'` | — |
| `registration` | text | no | `'none'` | One of `none`, `pending`, `approved`, `rejected` |
| `provider_ref` | text | yes | — | — |
| `settings` | jsonb | no | `'{}'` | Widget: greeting, color. SMS: missing |
| `last_seen_at` | timestamptz | yes | — | Widget loaded on an allowed website |
| `active` | boolean | no | `true` | — |

Rules: unique across the platform (`kind`, `address`); unique across the platform (`public_key`).

**PILOT-B8** enables the kinds `sms` and `email`. `address` is the phone number or the complete email address.

**Added when needed.** Kinds `whatsapp` and `facebook` are enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `messaging_window_hours` | integer | yes | — | — |

## conversation

One thread with a customer or staff member. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `channel_account_id` | uuid | yes | — | → [`channel_account`](11-conversations-and-ai.md#channel_account). Null for the staff assistant |
| `audience` | text | no | — | One of `customer`, `staff` |
| `customer_id` | uuid | yes | — | → [`customer`](04-crm.md#customer) |
| `visitor_name` | text | yes | — | — |
| `visitor_token_hash` | text | yes | — | Hash of the visitor id in the signed token |
| `visitor_phone` | text | yes | — | E.164. Left by the visitor, or sender of an SMS |
| `visitor_email` | text | yes | — | Lower case. Left by the visitor, or sender of an email |
| `customer_verified_at` | timestamptz | yes | — | Last use after the code in the chat was confirmed. Used from PILOT-B8 on |
| `status` | text | no | `'received'` | State of the [workflow](../state-machines.md#conversation): `received`, `ai_active`, `human_queued`, `waiting_customer`, `resolved`, `human_active`, `closed` |
| `handled_by` | text | yes | — | One of `ai`, `human` |
| `assignee_membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `intent` | text | yes | — | — |
| `summary` | text | yes | — | — |
| `locale` | text | yes | — | — |
| `previous_id` | uuid | yes | — | → [`conversation`](11-conversations-and-ai.md#conversation) |
| `ai_turn` | integer | no | `0` | Raised by each customer message and each takeover. An AI run with an older number saves nothing |
| `ai_shown_turn` | integer | yes | — | The turn of the last sentence of AI shown. A request of AI delivered again for this turn makes no second answer |
| `is_spam` | boolean | no | `false` | Later messages of this visitor are refused |
| `waiting_since` | timestamptz | yes | — | Start of `human_queued`. Null in every other status |
| `last_message_at` | timestamptz | no | — | — |

Rules: index (`tenant_id`, `status`, `last_message_at`); index (`tenant_id`, `customer_id`); index (`tenant_id`, `visitor_token_hash`); index (`tenant_id`, `visitor_phone`); index (`tenant_id`, `visitor_email`).

**Added in PILOT-B8.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `sender_unverified` | boolean | no | `false` | Started by an email whose headers named another thread, without DMARC `pass` or from an unknown sender |

**Added when needed.** Channel kind `phone` is enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `emergency_at` | timestamptz | yes | — | First emergency word heard |

## message

One utterance. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `conversation_id` | uuid | no | — | → [`conversation`](11-conversations-and-ai.md#conversation) |
| `author_type` | text | no | — | One of `customer`, `staff`, `ai`, `system` |
| `author_id` | uuid | yes | — | — |
| `channel` | text | no | — | Way on which it came or went. One of `web`, `phone`, `sms`, `email`, `whatsapp`, `facebook`. The portal counts as `web` |
| `kind` | text | no | `'text'` | One of `text`, `proposal`, `booking`, `event` |
| `body` | text | no | — | — |
| `data` | jsonb | yes | — | Card of a proposal or booking: services, start, address, price, visit, order, state |
| `ai_run_id` | uuid | yes | — | → [`ai_run`](11-conversations-and-ai.md#ai_run). Added in PILOT-B3 |
| `client_id` | uuid | yes | — | Made by the browser of the visitor |
| `is_internal` | boolean | no | `false` | — |
| `provider_ref` | text | yes | — | — |
| `delivery_state` | text | no | `'pending'` | One of `writing`, `pending`, `sent`, `delivered`, `failed`, `dropped` |
| `delivery_error` | text | yes | — | — |

Rules: index (`tenant_id`, `conversation_id`, `created_at`); unique (`tenant_id`, `conversation_id`, `provider_ref`) where `provider_ref is not null`; unique (`tenant_id`, `conversation_id`, `client_id`) where `client_id is not null`; check `kind in ('text','event') or data is not null`.

**Added in V1-B8.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `is_ai_assisted` | boolean | no | `false` | The text began as a suggestion of AI |

## voice_call

Telephony details. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `conversation_id` | uuid | no | — | → [`conversation`](11-conversations-and-ai.md#conversation) |
| `provider_ref` | text | no | — | — |
| `direction` | text | no | — | One of `in`, `out` |
| `from_number` | text | no | — | — |
| `to_number` | text | no | — | — |
| `started_at` | timestamptz | no | — | — |
| `duration_s` | integer | yes | — | — |
| `outcome` | text | yes | — | One of `ai_resolved`, `transferred`, `voicemail`, `failed` |
| `recording_consent` | boolean | no | `false` | — |
| `recording_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `transcript_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `expires_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `provider_ref`); index (`tenant_id`, `conversation_id`).

## handoff

Transfer to a person. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `conversation_id` | uuid | no | — | → [`conversation`](11-conversations-and-ai.md#conversation) |
| `ai_run_id` | uuid | yes | — | → [`ai_run`](11-conversations-and-ai.md#ai_run) |
| `reason` | text | no | — | One of `low_confidence`, `complaint`, `requested`, `tool_failure`, `provider_failure`, `after_hours`, `cost_limit`, `other_channel` |
| `summary` | text | no | — | — |
| `requested_at` | timestamptz | no | — | — |
| `accepted_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `accepted_at` | timestamptz | yes | — | — |
| `closed_at` | timestamptz | yes | — | Set when the conversation stops waiting for a person without anyone accepting, such as resolved or spam |

Rules: unique (`tenant_id`, `conversation_id`) where `accepted_at is null and closed_at is null`: one open handoff.

## ai_agent

Configured assistant. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `audience` | text | no | — | One of `customer`, `staff` |
| `enabled` | boolean | no | `false` | — |
| `tone` | text | no | `'friendly'` | One of `neutral`, `friendly`, `formal` |
| `operating_hours` | jsonb | no | — | Intervals per weekday, or always |
| `instructions` | text | yes | — | — |
| `allowed_tools` | text[] | no | `'{}'` | — |
| `handoff_threshold` | numeric(7,4) | no | `0.7` | Not used in the pilot |
| `locales` | text[] | no | `'{en,es}'` | — |
| `daily_cost_limit` | money | yes | — | Not used in the pilot. The limit is a setting of the platform |
| `currency` | char(3) | no | — | — |

Rules: unique (`tenant_id`, `name`); check `handoff_threshold between 0 and 1`.

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `custom_tool_ids` | uuid[] | no | `'{}'` | — |
| `knowledge_document_ids` | uuid[] | yes | — | Null means all documents of its audience |
| `published_config` | jsonb | yes | — | — |
| `published_at` | timestamptz | yes | — | — |

## ai_run

One model execution. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `ai_agent_id` | uuid | no | — | → [`ai_agent`](11-conversations-and-ai.md#ai_agent) |
| `conversation_id` | uuid | yes | — | → [`conversation`](11-conversations-and-ai.md#conversation). Null for the test chat |
| `model` | text | no | — | Provider and full id, such as `openrouter:deepseek/deepseek-v4.1-flash-1214` |
| `prompt_version` | text | no | — | — |
| `confidence` | numeric(7,4) | yes | — | Not used in the pilot |
| `outcome` | text | no | — | One of `replied`, `acted`, `handed_off`, `cancelled`, `failed` |
| `input_tokens` | integer | no | — | — |
| `output_tokens` | integer | no | — | — |
| `cost_micros` | bigint | no | — | Millionths of a US dollar |
| `latency_ms` | integer | no | — | — |
| `error` | text | yes | — | — |

Rules: index (`tenant_id`, `conversation_id`); index (`tenant_id`, `created_at`).

## ai_tool_call

A command AI issued. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `ai_run_id` | uuid | no | — | → [`ai_run`](11-conversations-and-ai.md#ai_run) |
| `position` | integer | no | — | — |
| `tool` | text | no | — | — |
| `arguments` | jsonb | no | — | — |
| `result` | jsonb | yes | — | — |
| `error` | text | yes | — | — |

Rules: unique (`tenant_id`, `ai_run_id`, `position`).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `approval_request_id` | uuid | yes | — | → [`approval_request`](12-automation-and-integrations.md#approval_request) |

## ai_citation

Evidence behind an answer. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `ai_run_id` | uuid | no | — | → [`ai_run`](11-conversations-and-ai.md#ai_run) |
| `chunk_id` | uuid | yes | — | → [`knowledge_chunk`](11-conversations-and-ai.md#knowledge_chunk). Cleared when the chunk is deleted |
| `tool_call_position` | integer | yes | — | — |
| `excerpt` | text | no | — | — |
| `score` | numeric(7,4) | yes | — | — |

Rules: index (`tenant_id`, `ai_run_id`).

## ai_cost_hold

The cost that a running answer of AI may still spend. Before each call of the model, a run adds the cost of one step to
its hold, in the same transaction as the check of the daily limit, so runs at the same time cannot all pass the check
and spend together. The run deletes its hold when it saves its `ai_run`. A hold whose last step is older than twice the time of an answer
counts no more, as after a worker stopped. Tenant-owned. Added in PILOT-B3.5 (review of #686).

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `id` | uuid | no | — | The run: the id of its event, or of the request of the test chat |
| `amount_micros` | bigint | no | — | Millionths of a US dollar |

Rules: index (`tenant_id`, `created_at`).

## ai_feedback

Human rating or correction. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `ai_run_id` | uuid | no | — | → [`ai_run`](11-conversations-and-ai.md#ai_run) |
| `rating` | integer | no | — | — |
| `correction` | text | yes | — | — |
| `given_by` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: unique (`tenant_id`, `ai_run_id`, `given_by`); check `rating between 1 and 5`.

## custom_tool

Tenant's own API as an AI tool. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `description` | text | no | — | — |
| `url` | text | no | — | — |
| `input_schema` | jsonb | no | — | — |
| `secret_ref` | text | yes | — | — |
| `requires_approval` | boolean | no | `true` | — |
| `timeout_ms` | integer | no | `10000` | — |
| `active` | boolean | no | `true` | — |

Rules: unique (`tenant_id`, `name`).

## agent_test_case

Tenant's test for an agent. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `ai_agent_id` | uuid | no | — | → [`ai_agent`](11-conversations-and-ai.md#ai_agent) |
| `name` | text | no | — | — |
| `messages` | jsonb | no | — | — |
| `expectation` | text | no | — | — |
| `last_passed` | boolean | yes | — | — |
| `last_run_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `ai_agent_id`, `name`).

## evaluation_run

Result of a test run; platform-wide runs belong to our own test tenant. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `ai_agent_id` | uuid | yes | — | → [`ai_agent`](11-conversations-and-ai.md#ai_agent) |
| `model` | text | no | — | — |
| `prompt_version` | text | no | — | — |
| `total` | integer | no | — | — |
| `passed` | integer | no | — | — |
| `attack_total` | integer | no | — | — |
| `attack_passed` | integer | no | — | — |
| `report_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `finished_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `created_at`); check `passed <= total and attack_passed <= attack_total`.

## knowledge_document

Price list, manual, policy or FAQ. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `title` | text | no | — | — |
| `audience` | text | no | — | One of `customer`, `staff` |
| `current_version_id` | uuid | yes | — | The published version. Points to [`knowledge_document_version`](11-conversations-and-ai.md#knowledge_document_version) without a foreign key, because the deletion of a company deletes tables in the order of their references |
| `archived_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `title`).

**Added when needed.** Can be limited to chosen agents.

## knowledge_document_version

One uploaded revision. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `document_id` | uuid | no | — | → [`knowledge_document`](11-conversations-and-ai.md#knowledge_document) |
| `version_no` | integer | no | — | — |
| `file_id` | uuid | no | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `status` | text | no | `'uploaded'` | State of the [workflow](../state-machines.md#knowledge-document-version): `uploaded`, `processing`, `failed`, `published`, `in_review`, `archived` |
| `checksum` | text | no | — | — |
| `error` | text | yes | — | One of `no_text`, `password`, `damaged`, `too_long`, `service_unavailable` |
| `uploaded_by` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |
| `published_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `document_id`, `version_no`); unique (`tenant_id`, `document_id`) where `status = 'published'`.

## knowledge_chunk

Searchable fragment. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `version_id` | uuid | no | — | → [`knowledge_document_version`](11-conversations-and-ai.md#knowledge_document_version) |
| `position` | integer | no | — | — |
| `heading` | text | yes | — | — |
| `content` | text | no | — | — |
| `search` | tsvector | no | — | — |
| `embedding` | vector(1024) | no | — | — |
| `embedding_model` | text | no | — | — |

Rules: unique (`tenant_id`, `version_id`, `position`); text index on `search`. No vector index: each search reads all passages of one company and one audience, as [PILOT-B2](../milestones/pilot/backend.md#pilot-b2-knowledge) decides.
