# Tenants and billing

[Data model](../data-model.md), section 1. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## tenant

A company using the platform. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `slug` | text | no | — | Used in the staff URL and subdomain |
| `legal_name` | text | no | — | — |
| `industry` | text | no | — | — |
| `status` | text | no | `'provisioning'` | State of the [workflow](../state-machines.md#tenant): `provisioning`, `active`, `purging`, `read_only`, `suspended`, `closing`, `deleted` |
| `platform_hold` | boolean | no | `false` | Set while suspended by an operator |
| `legal_hold` | boolean | no | `false` | Blocks deletion |
| `country` | text | no | — | ISO 3166-1 alpha-2 |
| `time_zone` | text | no | — | IANA name |
| `currency` | char(3) | no | — | — |
| `locale` | text | no | `'en-US'` | — |
| `closing_at` | timestamptz | yes | — | End of the 30-day window |

Rules: unique across the platform (`slug`).

**Added in PILOT-B11.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `is_demo` | boolean | no | `false` | A copy of the read-only demo company |

**Added in V1-B7.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `close_requested_by` | uuid | yes | — | → [`app_user`](02-identity-and-access.md#app_user). Operator who asked to delete a suspended company. A second operator approves |
| `close_requested_at` | timestamptz | yes | — | — |

Rules: check `(close_requested_by is null) = (close_requested_at is null)`.

## tenant_placement

Where the tenant's data lives. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `tenant_id` | uuid | no | — | → [`tenant`](01-tenants-and-billing.md#tenant) |
| `tier` | text | no | `'shared'` | One of `shared`, `dedicated` |
| `region` | text | no | — | — |
| `database_key` | text | no | — | Name of the connection secret |
| `bucket` | text | no | — | — |
| `kms_key_ref` | text | no | — | — |
| `stack_ref` | text | yes | — | CDK stack of dedicated resources |

Rules: unique across the platform (`tenant_id`).

## placement_move

Move between shared and dedicated. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `tenant_id` | uuid | no | — | → [`tenant`](01-tenants-and-billing.md#tenant) |
| `target_tier` | text | no | — | One of `shared`, `dedicated` |
| `target_region` | text | no | — | — |
| `phase` | text | no | `'create'` | One of `create`, `copy`, `catch_up`, `verify`, `switch`, `done`, `rolled_back` |
| `checks` | jsonb | no | `'{}'` | Row counts and checksums |
| `switched_at` | timestamptz | yes | — | — |
| `old_copy_delete_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`) where `phase not in ('done','rolled_back')`.

## tenant_job_step

Progress of creating or deleting a tenant. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `tenant_id` | uuid | no | — | → [`tenant`](01-tenants-and-billing.md#tenant) |
| `job` | text | no | — | One of `purge`, `provision`. Provision is used for dedicated databases |
| `step` | text | no | — | — |
| `state` | text | no | `'pending'` | One of `pending`, `done`, `failed` |
| `attempts` | integer | no | `0` | — |
| `error` | text | yes | — | — |
| `finished_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`tenant_id`, `job`, `step`); index (`job`, `state`) where `state <> 'done'`.

## contract

Signed Enterprise or pilot contract. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `tenant_id` | uuid | no | — | → [`tenant`](01-tenants-and-billing.md#tenant) |
| `reference` | text | no | — | — |
| `kind` | text | no | — | One of `pilot`, `enterprise` |
| `starts_on` | date | no | — | — |
| `ends_on` | date | no | — | — |
| `file_key` | text | yes | — | — |

Rules: unique across the platform (`reference`); check `ends_on > starts_on`.

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `uptime_target` | numeric(7,4) | yes | — | — |
| `account_manager` | text | yes | — | — |

## tenant_domain

Hostnames that resolve to the tenant. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `tenant_id` | uuid | no | — | → [`tenant`](01-tenants-and-billing.md#tenant) |
| `hostname` | text | no | — | Lower case |
| `kind` | text | no | — | One of `subdomain`, `custom` |
| `verified_at` | timestamptz | yes | — | — |
| `last_checked_at` | timestamptz | yes | — | — |
| `failed_since` | timestamptz | yes | — | — |

Rules: unique across the platform (`hostname`); index (`tenant_id`).

**Added when needed.** Kind `custom` is enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `certificate_ref` | text | yes | — | — |
| `distribution_ref` | text | yes | — | — |

## tenant_branding

White-label look. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `display_name` | text | no | — | — |
| `logo_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `colors` | jsonb | no | `'{}'` | — |
| `email_sender` | text | yes | — | — |

Rules: unique (`tenant_id`).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `email_domain_id` | uuid | yes | — | → [`email_domain`](01-tenants-and-billing.md#email_domain) |
| `legal_footer` | text | yes | — | — |

## email_domain

Own sender domain. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `domain` | text | no | — | — |
| `records` | jsonb | no | — | DNS records to add |
| `verified_at` | timestamptz | yes | — | — |
| `last_checked_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`domain`) where `verified_at is not null`, so a company cannot block a domain that it does not own; index (`domain`).

## tenant_setting

Business rules a tenant can tune. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `key` | text | no | — | Name from the settings catalog in code |
| `value` | jsonb | no | — | — |

Rules: unique (`tenant_id`, `key`).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `changed_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |

## plan

Basic, Professional, Enterprise. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `code` | text | no | — | One of `trial`, `basic`, `professional`, `enterprise` |
| `version_no` | integer | no | — | — |
| `name` | text | no | — | — |
| `price_monthly` | money | yes | — | Minor units |
| `price_yearly` | money | yes | — | Minor units |
| `currency` | char(3) | no | — | — |
| `active` | boolean | no | `true` | — |

Rules: unique across the platform (`code`, `version_no`).

## plan_entitlement

What a plan allows. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `plan_id` | uuid | no | — | → [`plan`](01-tenants-and-billing.md#plan) |
| `feature_key` | text | no | — | — |
| `enabled` | boolean | no | `true` | — |
| `limit_value` | integer | yes | — | Null means unlimited |

Rules: unique across the platform (`plan_id`, `feature_key`).

## subscription

The tenant's commercial agreement. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `plan_id` | uuid | no | — | → [`plan`](01-tenants-and-billing.md#plan) |
| `status` | text | no | `'trialing'` | State of the [workflow](../state-machines.md#subscription): `trialing`, `active`, `expired`, `cancelled`, `past_due`, `cancelling` |
| `billing_period` | text | yes | — | One of `monthly`, `yearly` |
| `trial_ends_at` | timestamptz | yes | — | — |
| `period_start` | timestamptz | no | — | — |
| `period_end` | timestamptz | no | — | — |
| `cancel_reason` | text | yes | — | — |
| `provider_customer_ref` | text | yes | — | — |
| `provider_ref` | text | yes | — | Stripe subscription |
| `payment_method_label` | text | yes | — | Such as Visa 4242 |
| `access_ends_at` | timestamptz | yes | — | End of access if nothing changes |

Rules: unique (`tenant_id`) where `status not in ('expired','cancelled')`; unique (`tenant_id`, `provider_ref`) where `provider_ref is not null`.

**Added in V1-B1.** An operator can activate a contract instead of a paid plan.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `contract_id` | uuid | yes | — | → [`contract`](01-tenants-and-billing.md#contract) |

## entitlement_override

Contract exceptions and paid add-ons. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `feature_key` | text | no | — | — |
| `enabled` | boolean | no | `true` | — |
| `limit_value` | integer | yes | — | Null means unlimited |
| `source` | text | no | `'contract'` | One of `contract`, `addon`, `support` |
| `reason` | text | no | — | — |
| `expires_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `feature_key`).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `contract_id` | uuid | yes | — | → [`contract`](01-tenants-and-billing.md#contract) |

## usage_counter

Metered use per calendar month in the time zone of the company. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `feature_key` | text | no | — | — |
| `period_start` | date | no | — | First day of the month |
| `used` | bigint | no | `0` | — |
| `warned_at_percent` | integer | yes | — | 80 or 100 |

Rules: unique (`tenant_id`, `feature_key`, `period_start`); check `used >= 0`.

**Added when needed.** New feature key `voice_minutes`.
