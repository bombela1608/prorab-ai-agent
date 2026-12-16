# Inventory and procurement

[Data model](../data-model.md), section 8. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## warehouse

A place holding stock, including a van. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `location_id` | uuid | yes | — | → [`location`](03-organisation-and-hr.md#location) |
| `employee_id` | uuid | yes | — | → [`employee`](03-organisation-and-hr.md#employee). Driver of a van |
| `name` | text | no | — | — |
| `kind` | text | no | `'building'` | One of `building`, `vehicle` |
| `archived_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `name`).

## stock_level

Current balance, derived from movements. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `warehouse_id` | uuid | no | — | → [`warehouse`](08-inventory-and-procurement.md#warehouse) |
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `on_hand` | numeric(14,4) | no | `0` | — |
| `reserved` | numeric(14,4) | no | `0` | — |
| `unit_cost` | money | no | `0` | Moving average |
| `reorder_point` | numeric(14,4) | yes | — | — |
| `reorder_quantity` | numeric(14,4) | yes | — | — |

Rules: unique (`tenant_id`, `warehouse_id`, `catalog_item_id`); check `reserved >= 0`.

## stock_movement

Append-only change of stock. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `warehouse_id` | uuid | no | — | → [`warehouse`](08-inventory-and-procurement.md#warehouse) |
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `quantity` | numeric(14,4) | no | — | Negative for stock out |
| `reason` | text | no | — | One of `receipt`, `sale`, `consumption`, `output`, `transfer`, `defect`, `return`, `adjustment` |
| `source_type` | text | yes | — | — |
| `source_id` | uuid | yes | — | — |
| `transfer_id` | uuid | yes | — | Same value on both sides of a transfer |
| `unit_cost` | money | yes | — | Minor units |
| `note` | text | yes | — | — |
| `actor_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `actor_id` | uuid | yes | — | — |

Rules: index (`tenant_id`, `catalog_item_id`, `warehouse_id`, `created_at`); index (`tenant_id`, `source_type`, `source_id`); check `quantity <> 0`.

## stock_reservation

Stock promised to an order. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `order_line_id` | uuid | yes | — | → [`order_line`](06-orders-and-scheduling.md#order_line) |
| `warehouse_id` | uuid | no | — | → [`warehouse`](08-inventory-and-procurement.md#warehouse) |
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `quantity` | numeric(14,4) | no | — | — |
| `is_shortage` | boolean | no | `false` | — |
| `released_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `catalog_item_id`, `warehouse_id`); check `quantity > 0`.

**Added when needed.** A reservation now belongs to an order line or a production order.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `production_order_id` | uuid | yes | — | → [`production_order`](09-production.md#production_order) |

## stock_count

Inventory inspection. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `warehouse_id` | uuid | no | — | → [`warehouse`](08-inventory-and-procurement.md#warehouse) |
| `started_at` | timestamptz | no | — | — |
| `posted_at` | timestamptz | yes | — | — |
| `started_by` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: unique (`tenant_id`, `warehouse_id`) where `posted_at is null`.

## stock_count_line

Inventory inspection. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `stock_count_id` | uuid | no | — | → [`stock_count`](08-inventory-and-procurement.md#stock_count) |
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `expected` | numeric(14,4) | no | — | — |
| `counted` | numeric(14,4) | yes | — | — |
| `counted_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `stock_count_id`, `catalog_item_id`).

## supplier

Vendor. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `email` | text | yes | — | — |
| `phone` | text | yes | — | — |
| `address` | jsonb | yes | — | — |
| `payment_terms_days` | integer | no | `30` | — |
| `currency` | char(3) | no | — | — |
| `archived_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `name`).

## supplier_item

What a vendor sells. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `supplier_id` | uuid | no | — | → [`supplier`](08-inventory-and-procurement.md#supplier) |
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `supplier_sku` | text | yes | — | — |
| `unit_cost` | money | no | — | Minor units |
| `lead_time_days` | integer | no | `0` | — |
| `minimum_quantity` | numeric(14,4) | no | `1` | — |
| `is_preferred` | boolean | no | `false` | — |

Rules: unique (`tenant_id`, `supplier_id`, `catalog_item_id`); unique (`tenant_id`, `catalog_item_id`) where `is_preferred`.

## purchase_order

Order to a supplier. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `number` | text | no | — | — |
| `supplier_id` | uuid | no | — | → [`supplier`](08-inventory-and-procurement.md#supplier) |
| `warehouse_id` | uuid | no | — | → [`warehouse`](08-inventory-and-procurement.md#warehouse) |
| `status` | text | no | `'draft'` | State of the [workflow](../state-machines.md#purchase-order): `draft`, `sent`, `pending_approval`, `partially_received`, `received`, `closed_short`, `cancelled` |
| `expected_on` | date | yes | — | — |
| `total` | money | no | — | Minor units |
| `currency` | char(3) | no | — | — |
| `sent_at` | timestamptz | yes | — | — |
| `confirm_token_hash` | text | yes | — | — |
| `close_reason` | text | yes | — | — |
| `created_by_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `created_by_id` | uuid | yes | — | — |

Rules: unique (`tenant_id`, `number`); index (`tenant_id`, `supplier_id`); index (`tenant_id`, `status`, `expected_on`).

## purchase_order_line

Line of that order. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `purchase_order_id` | uuid | no | — | → [`purchase_order`](08-inventory-and-procurement.md#purchase_order) |
| `position` | integer | no | — | — |
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `quantity` | numeric(14,4) | no | — | — |
| `received_quantity` | numeric(14,4) | no | `0` | — |
| `unit_cost` | money | no | — | Minor units |

Rules: unique (`tenant_id`, `purchase_order_id`, `position`); check `quantity > 0`.

## goods_receipt

What actually arrived. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `purchase_order_id` | uuid | no | — | → [`purchase_order`](08-inventory-and-procurement.md#purchase_order) |
| `received_at` | timestamptz | no | — | — |
| `received_by` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |
| `document_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |

Rules: index (`tenant_id`, `purchase_order_id`).

## goods_receipt_line

What actually arrived. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `goods_receipt_id` | uuid | no | — | → [`goods_receipt`](08-inventory-and-procurement.md#goods_receipt) |
| `purchase_order_line_id` | uuid | no | — | → [`purchase_order_line`](08-inventory-and-procurement.md#purchase_order_line) |
| `accepted` | numeric(14,4) | no | — | — |
| `rejected` | numeric(14,4) | no | `0` | — |
| `reject_reason` | text | yes | — | — |

Rules: unique (`tenant_id`, `goods_receipt_id`, `purchase_order_line_id`); check `accepted >= 0 and rejected >= 0`.
