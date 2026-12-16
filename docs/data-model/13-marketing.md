# Marketing

[Data model](../data-model.md), section 13. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## segment

Customer groups. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `rule` | jsonb | no | — | Tree of all, any and not |
| `size` | integer | no | `0` | — |
| `refreshed_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `name`).

**Added when needed.** Rules may use predictions.

## segment_member

Customer groups. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `segment_id` | uuid | no | — | → [`segment`](13-marketing.md#segment) |
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |

Rules: unique (`tenant_id`, `segment_id`, `customer_id`); index (`tenant_id`, `customer_id`).

## campaign

Ad or messaging campaign. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `ads`, `email`, `sms` |
| `name` | text | no | — | — |
| `state` | text | no | `'draft'` | One of `draft`, `scheduled`, `sending`, `sent`, `stopped` |
| `segment_id` | uuid | yes | — | → [`segment`](13-marketing.md#segment) |
| `content` | jsonb | yes | — | — |
| `test_share` | numeric(7,4) | yes | — | — |
| `budget` | money | yes | — | Minor units |
| `currency` | char(3) | no | — | — |
| `starts_at` | timestamptz | yes | — | — |
| `ends_at` | timestamptz | yes | — | — |
| `approved_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: index (`tenant_id`, `state`, `starts_at`).

**Added when needed.** Kind `ads` is enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | yes | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection) |
| `provider_ref` | text | yes | — | — |
| `daily_budget` | money | yes | — | Minor units |

## campaign_recipient

One person in one campaign. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `campaign_id` | uuid | no | — | → [`campaign`](13-marketing.md#campaign) |
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `variant` | text | no | `'a'` | One of `a`, `b` |
| `sent_at` | timestamptz | yes | — | — |
| `outcome` | text | no | `'pending'` | One of `pending`, `delivered`, `bounced`, `complained`, `skipped`, `failed` |
| `clicked_at` | timestamptz | yes | — | — |
| `unsubscribed_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `campaign_id`, `customer_id`); index (`tenant_id`, `campaign_id`, `outcome`).

## campaign_metric

Daily results. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `campaign_id` | uuid | no | — | → [`campaign`](13-marketing.md#campaign) |
| `day` | date | no | — | — |
| `spend` | money | no | `0` | Minor units |
| `currency` | char(3) | no | — | — |
| `impressions` | integer | no | `0` | — |
| `clicks` | integer | no | `0` | — |

Rules: unique (`tenant_id`, `campaign_id`, `day`).

## attribution

Link from demand to its cause. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `lead_id` | uuid | no | — | → [`lead`](04-crm.md#lead) |
| `touch` | text | no | — | One of `first`, `last` |
| `source_id` | uuid | yes | — | → [`lead_source`](04-crm.md#lead_source) |
| `campaign_id` | uuid | yes | — | → [`campaign`](13-marketing.md#campaign) |
| `utm` | jsonb | no | `'{}'` | — |
| `click_id` | text | yes | — | — |
| `touched_at` | timestamptz | no | — | — |

Rules: unique (`tenant_id`, `lead_id`, `touch`).

## survey

Feedback and satisfaction. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `questions` | jsonb | no | — | — |
| `enabled` | boolean | no | `false` | — |
| `delay_hours` | integer | no | `2` | — |

Rules: unique (`tenant_id`, `name`).

## survey_response

Feedback and satisfaction. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `survey_id` | uuid | no | — | → [`survey`](13-marketing.md#survey) |
| `order_id` | uuid | yes | — | → [`sales_order`](06-orders-and-scheduling.md#sales_order) |
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `token_hash` | text | no | — | — |
| `sent_at` | timestamptz | yes | — | — |
| `score` | integer | yes | — | — |
| `answers` | jsonb | yes | — | — |
| `comment` | text | yes | — | — |
| `answered_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`token_hash`); unique (`tenant_id`, `order_id`) where `order_id is not null`; check `score between 1 and 5`.
