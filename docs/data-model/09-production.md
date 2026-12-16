# Production

[Data model](../data-model.md), section 9. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## bill_of_materials

Recipe for a product. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `version_no` | integer | no | — | — |
| `output_quantity` | numeric(14,4) | no | — | — |
| `is_current` | boolean | no | `true` | — |

Rules: unique (`tenant_id`, `catalog_item_id`, `version_no`); unique (`tenant_id`, `catalog_item_id`) where `is_current`; check `output_quantity > 0`.

## bom_line

Recipe for a product. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `bom_id` | uuid | no | — | → [`bill_of_materials`](09-production.md#bill_of_materials) |
| `material_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `quantity` | numeric(14,4) | no | — | — |
| `waste_rate` | numeric(7,4) | no | `0` | — |

Rules: unique (`tenant_id`, `bom_id`, `material_item_id`); check `quantity > 0`.

## routing_step

Standard operations of the recipe. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `bom_id` | uuid | no | — | → [`bill_of_materials`](09-production.md#bill_of_materials) |
| `position` | integer | no | — | — |
| `name` | text | no | — | — |
| `skill_id` | uuid | yes | — | → [`skill`](03-organisation-and-hr.md#skill) |
| `resource_kind` | text | yes | — | — |
| `standard_minutes` | integer | no | — | — |

Rules: unique (`tenant_id`, `bom_id`, `position`).

## production_order

A batch to make. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `number` | text | no | — | — |
| `order_line_id` | uuid | yes | — | → [`order_line`](06-orders-and-scheduling.md#order_line). Null for stock |
| `bom_id` | uuid | no | — | → [`bill_of_materials`](09-production.md#bill_of_materials) |
| `warehouse_id` | uuid | no | — | → [`warehouse`](08-inventory-and-procurement.md#warehouse) |
| `status` | text | no | `'planned'` | State of the [workflow](../state-machines.md#production-order): `planned`, `released`, `in_progress`, `paused`, `quality_check`, `completed`, `cancelled` |
| `quantity` | numeric(14,4) | no | — | — |
| `good_quantity` | numeric(14,4) | no | `0` | — |
| `scrap_quantity` | numeric(14,4) | no | `0` | — |
| `planned_start` | timestamptz | yes | — | — |
| `due_at` | timestamptz | no | — | — |
| `unit_cost` | money | yes | — | Minor units |
| `pause_reason` | text | yes | — | — |
| `cancel_reason` | text | yes | — | — |

Rules: unique (`tenant_id`, `number`); index (`tenant_id`, `status`, `due_at`); check `quantity > 0`.

## production_step

Actual operation. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `production_order_id` | uuid | no | — | → [`production_order`](09-production.md#production_order) |
| `routing_step_id` | uuid | yes | — | → [`routing_step`](09-production.md#routing_step). Null for added rework |
| `position` | integer | no | — | — |
| `name` | text | no | — | — |
| `employee_id` | uuid | yes | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `resource_id` | uuid | yes | — | → [`resource`](06-orders-and-scheduling.md#resource) |
| `planned_start` | timestamptz | yes | — | — |
| `planned_end` | timestamptz | yes | — | — |
| `started_at` | timestamptz | yes | — | — |
| `finished_at` | timestamptz | yes | — | — |
| `deviation_reason` | text | yes | — | — |

Rules: unique (`tenant_id`, `production_order_id`, `position`); index (`tenant_id`, `resource_id`, `planned_start`).
