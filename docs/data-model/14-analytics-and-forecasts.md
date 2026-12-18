# Analytics and forecasts

[Data model](../data-model.md), section 14. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## metric_definition

Shared meaning of each KPI. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `key` | text | no | — | — |
| `name` | text | no | — | — |
| `unit` | text | no | — | One of `money`, `count`, `percent`, `duration`, `score` |
| `description` | text | no | — | — |
| `dimensions` | text[] | no | — | — |
| `good_direction` | text | no | — | One of `up`, `down` |
| `definition_version` | integer | no | `1` | — |

Rules: unique across the platform (`key`).

## metric_value

KPI per period and dimension. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `metric_id` | uuid | no | — | → [`metric_definition`](14-analytics-and-forecasts.md#metric_definition) |
| `period_start` | date | no | — | — |
| `grain` | text | no | — | One of `day`, `week`, `month`, `quarter` |
| `dimensions` | jsonb | no | `'{}'` | — |
| `value` | numeric(14,4) | no | — | — |
| `currency` | text | yes | — | — |
| `data_version` | text | no | — | — |

Rules: unique (`tenant_id`, `metric_id`, `grain`, `period_start`, `dimensions`, `data_version`).

## insight

Explanation of a change. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `metric_id` | uuid | no | — | → [`metric_definition`](14-analytics-and-forecasts.md#metric_definition) |
| `period_start` | date | no | — | — |
| `period_end` | date | no | — | — |
| `compare_start` | date | no | — | — |
| `compare_end` | date | no | — | — |
| `change` | numeric(14,4) | no | — | — |
| `drivers` | jsonb | no | — | — |
| `narrative` | text | no | — | — |
| `ai_run_id` | uuid | yes | — | → [`ai_run`](11-conversations-and-ai.md#ai_run) |
| `data_version` | text | no | — | — |

Rules: index (`tenant_id`, `metric_id`, `period_start`).

## forecast

Prediction with uncertainty. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `metric_id` | uuid | no | — | → [`metric_definition`](14-analytics-and-forecasts.md#metric_definition) |
| `filters` | jsonb | no | `'{}'` | — |
| `model` | text | no | — | — |
| `trained_until` | date | no | — | — |
| `usual_error` | numeric(7,4) | yes | — | — |
| `data_version` | text | no | — | — |

Rules: index (`tenant_id`, `metric_id`, `created_at`).

## forecast_point

Prediction with uncertainty. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `forecast_id` | uuid | no | — | → [`forecast`](14-analytics-and-forecasts.md#forecast) |
| `period_start` | date | no | — | — |
| `value` | numeric(14,4) | no | — | — |
| `low` | numeric(14,4) | no | — | — |
| `high` | numeric(14,4) | no | — | — |

Rules: unique (`tenant_id`, `forecast_id`, `period_start`); check `low <= value and value <= high`.

## scenario

What-if analysis. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `assumptions` | jsonb | no | — | Key, value, source |
| `base_forecast_id` | uuid | yes | — | → [`forecast`](14-analytics-and-forecasts.md#forecast) |
| `result` | jsonb | no | — | — |
| `created_by_membership_id` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: unique (`tenant_id`, `name`).

## anomaly

Detected deviation or risk. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `metric_id` | uuid | yes | — | → [`metric_definition`](14-analytics-and-forecasts.md#metric_definition) |
| `rule_key` | text | yes | — | Fixed rule instead of a metric |
| `period_start` | date | no | — | — |
| `dimensions` | jsonb | no | `'{}'` | — |
| `expected` | numeric(14,4) | yes | — | — |
| `actual` | numeric(14,4) | yes | — | — |
| `severity` | integer | no | — | — |
| `status` | text | no | `'detected'` | State of the [workflow](../state-machines.md#anomaly): `detected`, `acknowledged`, `acting`, `resolved`, `dismissed` |
| `group_id` | uuid | yes | — | → [`anomaly`](14-analytics-and-forecasts.md#anomaly) |
| `owner_membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `review_at` | timestamptz | yes | — | — |
| `dismiss_reason` | text | yes | — | — |

Rules: index (`tenant_id`, `status`, `severity`); check `num_nonnulls(metric_id, rule_key) = 1`; check `severity between 1 and 3`.

## recommendation

Suggested response. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `anomaly_id` | uuid | yes | — | → [`anomaly`](14-analytics-and-forecasts.md#anomaly) |
| `insight_id` | uuid | yes | — | → [`insight`](14-analytics-and-forecasts.md#insight) |
| `title` | text | no | — | — |
| `workflow_template_key` | text | yes | — | — |
| `parameters` | jsonb | no | `'{}'` | — |
| `expected_effect` | jsonb | no | — | — |
| `applied_run_id` | uuid | yes | — | → [`workflow_run`](12-automation-and-integrations.md#workflow_run) |
| `measured_effect` | jsonb | yes | — | — |

Rules: index (`tenant_id`, `anomaly_id`); check `num_nonnulls(anomaly_id, insight_id) = 1`.

## report

Generated or scheduled report. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `definition` | jsonb | no | — | — |
| `schedule` | text | yes | — | Cron expression |
| `recipients` | uuid[] | no | `'{}'` | — |
| `last_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `last_data_version` | text | yes | — | — |

Rules: unique (`tenant_id`, `name`).

## prediction

Probability with reasons. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `lead_win`, `customer_loss`, `next_purchase` |
| `subject_type` | text | no | — | Table name of the record |
| `subject_id` | uuid | no | — | Checked by the command, no foreign key |
| `probability` | numeric(7,4) | no | — | — |
| `reasons` | text[] | no | — | — |
| `suggestion` | text | yes | — | — |
| `model_version` | text | no | — | — |
| `scored_at` | timestamptz | no | — | — |

Rules: unique (`tenant_id`, `kind`, `subject_type`, `subject_id`); check `probability between 0 and 1`.

## bi_credential

Read-only warehouse access. Tenant-owned. Before it ships, the warehouse holds one schema of views per company, without contacts and free text. The database role of a credential sees only rows of its company, through row-level security. Creating, using and revoking a credential are written to [`audit_log`](02-identity-and-access.md#audit_log).

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `username` | text | no | — | — |
| `secret_ref` | text | no | — | — |
| `created_by_membership_id` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |
| `expires_at` | timestamptz | no | — | At most 90 days after creation |
| `allowed_ips` | cidr[] | yes | — | If set, only these addresses can connect |
| `revoked_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `name`); unique across the platform (`username`); check `expires_at <= created_at + interval '90 days'`.
