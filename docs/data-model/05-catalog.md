# Catalog

[Data model](../data-model.md), section 5. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## catalog_category

Grouping. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `parent_id` | uuid | yes | — | → [`catalog_category`](05-catalog.md#catalog_category) |
| `archived_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `parent_id`, `name`).

## catalog_item

Anything sold or consumed. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `service`, `product`, `material`, `bundle` |
| `sku` | text | yes | — | — |
| `barcode` | text | yes | — | — |
| `name` | text | no | — | — |
| `description` | text | yes | — | — |
| `unit` | text | no | `'each'` | — |
| `duration_minutes` | integer | yes | — | Services only |
| `track_stock` | boolean | no | `false` | — |
| `tax_category` | text | no | `'standard'` | — |
| `custom` | jsonb | no | `'{}'` | — |
| `archived_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `sku`) where `sku is not null`; unique (`tenant_id`, `barcode`) where `barcode is not null`; check `kind <> 'service' or duration_minutes > 0`.

**Added in V1-B9.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `category_id` | uuid | yes | — | → [`catalog_category`](05-catalog.md#catalog_category) |

**Added in PILOT-B3.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `place` | text | yes | — | One of `customer`, `location`. Services only |

Rules: check `(kind = 'service') = (place is not null)`.

## bundle_component

Contents of a bundle. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `bundle_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `component_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `quantity` | numeric(14,4) | no | — | — |

Rules: unique (`tenant_id`, `bundle_item_id`, `component_item_id`); check `quantity > 0 and bundle_item_id <> component_item_id`.

## price_list

Prices by segment, location or period. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `currency` | char(3) | no | — | — |
| `location_id` | uuid | yes | — | → [`location`](03-organisation-and-hr.md#location) |
| `customer_id` | uuid | yes | — | → [`customer`](04-crm.md#customer) |
| `is_default` | boolean | no | `false` | — |
| `valid_from` | date | yes | — | — |
| `valid_to` | date | yes | — | — |

Rules: unique (`tenant_id`, `name`); unique (`tenant_id`, `currency`) where `is_default`.

## price

Prices by segment, location or period. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `price_list_id` | uuid | no | — | → [`price_list`](05-catalog.md#price_list) |
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `amount` | money | no | — | Minor units |
| `min_quantity` | numeric(14,4) | no | `1` | — |

Rules: unique (`tenant_id`, `price_list_id`, `catalog_item_id`, `min_quantity`); check `amount >= 0`.

## service_requirement

What a service needs. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `catalog_item_id` | uuid | no | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `skill_id` | uuid | yes | — | → [`skill`](03-organisation-and-hr.md#skill) |
| `resource_kind` | text | yes | — | — |
| `quantity` | integer | no | `1` | — |

Rules: index (`tenant_id`, `catalog_item_id`); check `num_nonnulls(skill_id, resource_kind) = 1`; check `quantity > 0`.

## service_area

Where a location serves. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `name` | text | no | — | — |
| `postal_codes` | text[] | no | — | — |
| `travel_fee` | money | no | `0` | Minor units |
| `currency` | char(3) | no | — | — |

Rules: unique (`tenant_id`, `location_id`, `name`).

## tax_rate

Tax by jurisdiction. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `jurisdiction` | text | no | — | — |
| `tax_category` | text | no | — | — |
| `rate` | numeric(7,6) | no | — | 0.08875 is 8.875% |
| `valid_from` | date | no | — | — |
| `valid_to` | date | yes | — | — |

Rules: unique (`tenant_id`, `jurisdiction`, `tax_category`, `valid_from`); check `rate >= 0 and rate < 1`.
