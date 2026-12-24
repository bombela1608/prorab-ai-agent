# Organisation and HR

[Data model](../data-model.md), section 3. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## location

Branch, shop, restaurant or workshop. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `address` | jsonb | yes | — | Null until the first location is saved |
| `geo` | point | yes | — | Longitude and latitude, as point(longitude, latitude). Null until the worker found it after the address was saved (PILOT-B6) |
| `time_zone` | text | no | — | IANA name |
| `business_hours` | jsonb | no | — | Intervals per weekday, plus exceptions |
| `archived_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `name`).

## department

Division used for filtering and budgets. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `location_id` | uuid | yes | — | → [`location`](03-organisation-and-hr.md#location) |
| `parent_id` | uuid | yes | — | → [`department`](03-organisation-and-hr.md#department) |

Rules: unique (`tenant_id`, `name`).

## employee

Anyone who does work, with or without a login. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `full_name` | text | no | — | — |
| `position` | text | yes | — | — |
| `phone` | text | yes | — | — |
| `hired_on` | date | yes | — | — |
| `left_on` | date | yes | — | — |

Rules: unique (`tenant_id`, `membership_id`) where `membership_id is not null`; check `left_on is null or hired_on is null or left_on >= hired_on`.

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `department_id` | uuid | yes | — | → [`department`](03-organisation-and-hr.md#department) |

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `cost_rate` | money | yes | — | Per hour |
| `currency` | char(3) | yes | — | — |
| `overtime_rule` | text | yes | — | — |

## skill

Who can do what. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |

Rules: unique (`tenant_id`, `name`).

## employee_skill

Who can do what. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `skill_id` | uuid | no | — | → [`skill`](03-organisation-and-hr.md#skill) |
| `certified_until` | date | yes | — | — |

Rules: unique (`tenant_id`, `employee_id`, `skill_id`).

## shift

Planned working time. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `starts_at` | timestamptz | no | — | — |
| `ends_at` | timestamptz | no | — | — |

Rules: index (`tenant_id`, `employee_id`, `starts_at`); check `ends_at > starts_at`; two shifts of one employee do not overlap (exclusion).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `template_id` | uuid | yes | — | → [`shift_template`](03-organisation-and-hr.md#shift_template) |
| `published_at` | timestamptz | yes | — | — |

## time_off

Absence that blocks scheduling. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `kind` | text | no | — | One of `vacation`, `sick`, `unpaid`, `other` |
| `starts_at` | timestamptz | no | — | — |
| `ends_at` | timestamptz | no | — | — |
| `decision` | text | yes | — | One of `approved`, `rejected`. Null while requested |
| `approved_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: index (`tenant_id`, `employee_id`, `starts_at`); check `ends_at > starts_at`.

**Added when needed.** Requests are entered by employees and decided by a manager.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `note` | text | yes | — | — |

## time_entry

Actual time worked. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `appointment_id` | uuid | yes | — | → [`appointment`](06-orders-and-scheduling.md#appointment) |
| `started_at` | timestamptz | no | — | — |
| `ended_at` | timestamptz | yes | — | — |
| `corrected_from_id` | uuid | yes | — | → [`time_entry`](03-organisation-and-hr.md#time_entry) |

Rules: unique (`tenant_id`, `employee_id`) where `ended_at is null`; check `ended_at is null or ended_at >= started_at`.

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `production_step_id` | uuid | yes | — | → [`production_step`](09-production.md#production_step) |

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `location_id` | uuid | yes | — | → [`location`](03-organisation-and-hr.md#location) |
| `clock_in_geo` | point | yes | — | — |
| `timesheet_id` | uuid | yes | — | → [`timesheet`](03-organisation-and-hr.md#timesheet) |

## shift_template

Reusable shift pattern. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `pattern` | jsonb | no | — | Shifts by weekday, skill and number of people |

Rules: unique (`tenant_id`, `name`).

## shift_swap

Request to exchange a shift. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `shift_id` | uuid | no | — | → [`shift`](03-organisation-and-hr.md#shift) |
| `from_employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `to_employee_id` | uuid | yes | — | → [`employee`](03-organisation-and-hr.md#employee). Null offers the shift to everyone |
| `decision` | text | yes | — | One of `approved`, `rejected` |
| `decided_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: unique (`tenant_id`, `shift_id`) where `decision is null`.

## timesheet

Approved time of one employee for a period. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `period_start` | date | no | — | — |
| `period_end` | date | no | — | — |
| `total_minutes` | integer | no | — | — |
| `overtime_minutes` | integer | no | `0` | — |
| `flags` | text[] | no | `'{}'` | — |
| `approved_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `approved_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `employee_id`, `period_start`).

## vacancy

Hiring. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `title` | text | no | — | — |
| `location_id` | uuid | yes | — | → [`location`](03-organisation-and-hr.md#location) |
| `description` | text | no | — | — |
| `public_token` | text | no | — | Random, at least 128 bits. Names the vacancy in `/apply/{publicToken}` on the hostname of the company |
| `closed_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`public_token`).

## candidate

Hiring. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `vacancy_id` | uuid | no | — | → [`vacancy`](03-organisation-and-hr.md#vacancy) |
| `full_name` | text | no | — | — |
| `email` | text | yes | — | — |
| `phone` | text | yes | — | — |
| `stage` | text | no | `'applied'` | — |
| `resume_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `summary` | text | yes | — | Written by AI, without a rating |
| `hired_employee_id` | uuid | yes | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `delete_after` | date | no | — | — |

Rules: index (`tenant_id`, `vacancy_id`, `stage`).
