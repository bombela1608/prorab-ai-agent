# Logistics

[Data model](../data-model.md), section 10. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## route

One employee's or vehicle's day. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `service_date` | date | no | — | — |
| `distance_m` | integer | no | `0` | — |
| `duration_s` | integer | no | `0` | — |
| `optimized_at` | timestamptz | yes | — | — |
| `accepted_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `employee_id`, `service_date`).

## route_stop

Ordered stop. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `route_id` | uuid | no | — | → [`route`](10-logistics.md#route) |
| `position` | integer | no | — | — |
| `appointment_id` | uuid | yes | — | → [`appointment`](06-orders-and-scheduling.md#appointment) |
| `eta` | timestamptz | yes | — | — |
| `eta_notified` | timestamptz | yes | — | Last ETA sent to the customer |

Rules: `unique (tenant_id, route_id, position) deferrable initially deferred`.

**Added when needed.** A stop is an appointment or a delivery. Applied once 4.3 is live.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `delivery_id` | uuid | yes | — | → [`delivery`](06-orders-and-scheduling.md#delivery) |

## position_ping

GPS position during work. Tenant-owned, append-only. Personal data of the employee: stored only during the employee's own visits, and deleted after 30 days.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `geo` | point | no | — | — |
| `accuracy_m` | integer | yes | — | — |
| `recorded_at` | timestamptz | no | — | Time of the phone. Accepted only between departure and finish of a visit of this employee, and not in the future |

Rules: index (`tenant_id`, `employee_id`, `recorded_at`).
