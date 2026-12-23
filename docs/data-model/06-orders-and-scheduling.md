# Orders and scheduling

[Data model](../data-model.md), section 6. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## quote

A priced offer, one row per revision. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `number` | text | no | — | — |
| `revision` | integer | no | `1` | — |
| `lead_id` | uuid | yes | — | → [`lead`](04-crm.md#lead) |
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `address_id` | uuid | yes | — | → [`customer_address`](04-crm.md#customer_address) |
| `status` | text | no | `'draft'` | State of the [workflow](../state-machines.md#quote): `draft`, `sent`, `pending_approval`, `accepted`, `declined`, `expired`, `superseded`, `withdrawn` |
| `valid_until` | date | no | — | — |
| `subtotal` | money | no | — | Minor units |
| `discount_total` | money | no | `0` | Minor units |
| `tax_total` | money | no | — | Minor units |
| `total` | money | no | — | Minor units |
| `currency` | char(3) | no | — | — |
| `message` | text | yes | — | — |
| `supersedes_id` | uuid | yes | — | → [`quote`](06-orders-and-scheduling.md#quote) |
| `sent_at` | timestamptz | yes | — | — |
| `viewed_at` | timestamptz | yes | — | First opening of the link |
| `accepted_name` | text | yes | — | Typed by the customer. Null if a member recorded the agreement |
| `accepted_note` | text | yes | — | Set if a member recorded the agreement |
| `accepted_ip` | inet | yes | — | — |
| `accepted_at` | timestamptz | yes | — | — |
| `decline_reason` | text | yes | — | — |
| `pdf_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `pdf_checksum` | text | yes | — | — |
| `emailed_at` | timestamptz | yes | — | When the worker emailed the sent quote to the customer. A repeated event sends nothing |
| `accepted_emailed_at` | timestamptz | yes | — | When the worker emailed the accepted quote back to the customer. A repeated event sends nothing |
| `link_version` | integer | no | `1` | Raised to end the signed links of this record. See [PILOT-B4](../milestones/pilot/backend.md#pilot-b4-quotes) |
| `created_by_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `created_by_id` | uuid | yes | — | — |

Rules: unique (`tenant_id`, `number`, `revision`); index (`tenant_id`, `customer_id`); index (`tenant_id`, `status`, `valid_until`); index (`tenant_id`, `supersedes_id`); check `total >= 0`.

**Added in V1-B8.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `is_ai_assisted` | boolean | no | `false` | The draft was made by AI |

## quote_line

Line of an offer. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `quote_id` | uuid | no | — | → [`quote`](06-orders-and-scheduling.md#quote) |
| `position` | integer | no | — | — |
| `catalog_item_id` | uuid | yes | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `description` | text | no | — | — |
| `quantity` | numeric(14,4) | no | — | — |
| `unit_price` | money | no | — | Minor units |
| `discount` | money | no | `0` | Minor units |
| `tax_rate` | numeric(7,6) | no | `0` | — |
| `total` | money | no | — | Minor units |

Rules: unique (`tenant_id`, `quote_id`, `position`); check `quantity > 0 and unit_price >= 0 and discount between 0 and quantity * unit_price`, named `line_amounts`.

## sales_order

The agreed commitment to a customer. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `number` | text | no | — | — |
| `name` | text | yes | — | Name of the job, such as "Kitchen faucet replacement". At most 200 characters |
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `lead_id` | uuid | yes | — | → [`lead`](04-crm.md#lead) |
| `source_id` | uuid | yes | — | → [`lead_source`](04-crm.md#lead_source) |
| `address_id` | uuid | yes | — | → [`customer_address`](04-crm.md#customer_address) |
| `status` | text | no | `'requested'` | State of the [workflow](../state-machines.md#order): `requested`, `confirmed`, `cancelled`, `in_progress`, `on_hold`, `completed`, `closed` |
| `hold_reason` | text | yes | — | One of `parts`, `payment`, `customer`, `other` |
| `cancel_reason` | text | yes | — | — |
| `requested_from` | timestamptz | yes | — | — |
| `requested_to` | timestamptz | yes | — | — |
| `subtotal` | money | no | — | Minor units |
| `discount_total` | money | no | `0` | Minor units |
| `tax_total` | money | no | — | Minor units |
| `total` | money | no | — | Minor units |
| `currency` | char(3) | no | — | — |
| `confirmed_at` | timestamptz | yes | — | — |
| `completed_at` | timestamptz | yes | — | — |
| `custom` | jsonb | no | `'{}'` | — |
| `created_by_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `created_by_id` | uuid | yes | — | — |

Rules: unique (`tenant_id`, `number`); index (`tenant_id`, `customer_id`); index (`tenant_id`, `status`, `location_id`); check `status <> 'on_hold' or hold_reason is not null`.

**Added in PILOT-B4.** A quote can be used for one order only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `quote_id` | uuid | yes | — | → [`quote`](06-orders-and-scheduling.md#quote) |

**Added in PILOT-B3.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `conversation_id` | uuid | yes | — | → [`conversation`](11-conversations-and-ai.md#conversation) |

## order_line

What was ordered. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `order_id` | uuid | no | — | → [`sales_order`](06-orders-and-scheduling.md#sales_order) |
| `position` | integer | no | — | — |
| `catalog_item_id` | uuid | yes | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `description` | text | no | — | — |
| `quantity` | numeric(14,4) | no | — | — |
| `unit_price` | money | no | — | Minor units |
| `discount` | money | no | `0` | Minor units |
| `tax_rate` | numeric(7,6) | no | `0` | — |
| `total` | money | no | — | Minor units |
| `fulfilment` | text | no | — | One of `appointment`, `delivery`, `pickup`, `production` |
| `fulfilled_quantity` | numeric(14,4) | no | `0` | — |
| `removed_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `order_id`, `position`); check `fulfilled_quantity >= 0 and fulfilled_quantity <= quantity`; check `quantity > 0 and unit_price >= 0 and discount between 0 and quantity * unit_price`, named `line_amounts`.

**Added when needed.** Fulfilment `pickup` is enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `pickup_warehouse_id` | uuid | yes | — | → [`warehouse`](08-inventory-and-procurement.md#warehouse) |

**Added when needed.** Fulfilment `production` is enabled.

**Added when needed.** Fulfilment `delivery` is enabled.

## appointment

Work, visit or reservation at a set time. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `order_id` | uuid | yes | — | → [`sales_order`](06-orders-and-scheduling.md#sales_order) |
| `kind` | text | no | — | One of `on_site`, `on_premises`, `remote`, `reservation` |
| `status` | text | no | `'held'` | State of the [workflow](../state-machines.md#appointment): `held`, `scheduled`, `cancelled`, `en_route`, `arrived`, `in_progress`, `no_show`, `completed`, `incomplete` |
| `starts_at` | timestamptz | no | — | — |
| `ends_at` | timestamptz | no | — | — |
| `hold_expires_at` | timestamptz | yes | — | — |
| `address_id` | uuid | yes | — | → [`customer_address`](04-crm.md#customer_address) |
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `follow_up_of_id` | uuid | yes | — | → [`appointment`](06-orders-and-scheduling.md#appointment) |
| `cancel_reason` | text | yes | — | — |
| `departed_at` | timestamptz | yes | — | — |
| `arrived_at` | timestamptz | yes | — | — |
| `started_at` | timestamptz | yes | — | — |
| `finished_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `starts_at`); index (`tenant_id`, `order_id`); check `ends_at > starts_at`; check `status <> 'held' or hold_expires_at is not null`; check `kind <> 'on_site' or address_id is not null`.

**Added in PILOT-B3.** The check for `on_site` also accepts a `held_address`, and a visit in `cancelled`.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `held_address` | jsonb | yes | — | Address of a time held in the chat, before the customer exists. Emptied by the booking and at the end of the hold |
| `conversation_id` | uuid | yes | — | → [`conversation`](11-conversations-and-ai.md#conversation). Chat that holds or booked this time |

Rules: index (`tenant_id`, `conversation_id`); check `held_address is null or status = 'held'`.

**Added in PILOT-B4.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `link_version` | integer | no | `1` | Raised to end the signed links of this record. See [PILOT-B4](../milestones/pilot/backend.md#pilot-b4-quotes) |

**Added when needed.** Kind `reservation` is enabled.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `party_size` | integer | yes | — | — |

## appointment_assignment

Who does it. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `appointment_id` | uuid | no | — | → [`appointment`](06-orders-and-scheduling.md#appointment) |
| `employee_id` | uuid | no | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `is_lead` | boolean | no | `false` | — |
| `period` | tstzrange | no | — | Time of the appointment. From PILOT-B6 it ends after the travel time to the next visit of the same day, at the latest when that visit starts |
| `is_blocking` | boolean | no | `true` | False once the appointment ends |

Rules: unique (`tenant_id`, `appointment_id`, `employee_id`); `exclude using gist (tenant_id with =, employee_id with =, period with &&) where (is_blocking)`.

## resource

Vehicle, room, table, chair or workstation. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `kind` | text | no | — | One of `vehicle`, `room`, `table`, `chair`, `workstation`, `other` |
| `name` | text | no | — | — |
| `capacity` | integer | no | `1` | — |
| `turnover_minutes` | integer | no | `0` | — |
| `combinable_with` | uuid[] | no | `'{}'` | — |
| `active` | boolean | no | `true` | — |

Rules: unique (`tenant_id`, `location_id`, `name`); check `capacity > 0`.

**Added when needed.** Tables, rooms and chairs are used, not only workstations.

## appointment_resource

What it occupies. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `appointment_id` | uuid | no | — | → [`appointment`](06-orders-and-scheduling.md#appointment) |
| `resource_id` | uuid | no | — | → [`resource`](06-orders-and-scheduling.md#resource) |
| `quantity` | integer | no | `1` | — |
| `is_exclusive` | boolean | no | — | True when capacity is one |
| `period` | tstzrange | no | — | — |
| `is_blocking` | boolean | no | `true` | — |

Rules: unique (`tenant_id`, `appointment_id`, `resource_id`); `exclude using gist (tenant_id with =, resource_id with =, period with &&) where (is_blocking and is_exclusive)`; check `quantity > 0`.

## checklist_template

Proof of completed work. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `catalog_item_id` | uuid | yes | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `items` | jsonb | no | — | Type, text, required, condition |
| `requires_signature` | boolean | no | `false` | — |
| `active` | boolean | no | `true` | — |

Rules: unique (`tenant_id`, `name`).

## checklist_result

Proof of completed work. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `appointment_id` | uuid | no | — | → [`appointment`](06-orders-and-scheduling.md#appointment) |
| `template_id` | uuid | no | — | → [`checklist_template`](06-orders-and-scheduling.md#checklist_template) |
| `items_snapshot` | jsonb | no | — | Template as it was answered |
| `answers` | jsonb | no | — | — |
| `signed_by` | text | yes | — | — |
| `signature_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `pdf_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `geo` | point | yes | — | — |
| `submitted_at` | timestamptz | no | — | — |

Rules: unique (`tenant_id`, `appointment_id`, `template_id`).

## delivery

Shipment or courier drop. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `order_id` | uuid | no | — | → [`sales_order`](06-orders-and-scheduling.md#sales_order) |
| `address_id` | uuid | no | — | → [`customer_address`](04-crm.md#customer_address) |
| `zone_id` | uuid | yes | — | → [`delivery_zone`](06-orders-and-scheduling.md#delivery_zone) |
| `status` | text | no | `'held'` | State of the [workflow](../state-machines.md#appointment): `held`, `scheduled`, `cancelled`, `en_route`, `arrived`, `in_progress`, `no_show`, `completed`, `incomplete` |
| `window_start` | timestamptz | no | — | — |
| `window_end` | timestamptz | no | — | — |
| `hold_expires_at` | timestamptz | yes | — | — |
| `courier_employee_id` | uuid | yes | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `carrier` | text | yes | — | — |
| `tracking_ref` | text | yes | — | — |
| `proof_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `return_reason` | text | yes | — | — |
| `cancel_reason` | text | yes | — | — |

Rules: index (`tenant_id`, `order_id`); index (`tenant_id`, `window_start`, `status`); check `window_end > window_start`; check `num_nonnulls(courier_employee_id, carrier) <= 1`.

## delivery_line

What is in the delivery. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `delivery_id` | uuid | no | — | → [`delivery`](06-orders-and-scheduling.md#delivery) |
| `order_line_id` | uuid | no | — | → [`order_line`](06-orders-and-scheduling.md#order_line) |
| `quantity` | numeric(14,4) | no | — | — |
| `returned_quantity` | numeric(14,4) | no | `0` | — |

Rules: unique (`tenant_id`, `delivery_id`, `order_line_id`); check `quantity > 0 and returned_quantity between 0 and quantity`.

## delivery_zone

Area served by own couriers. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |
| `name` | text | no | — | — |
| `postal_codes` | text[] | no | — | — |
| `fee` | money | no | `0` | Minor units |
| `minimum_order` | money | yes | — | Minor units |
| `currency` | char(3) | no | — | — |
| `windows` | jsonb | no | — | Time windows with number of places |

Rules: unique (`tenant_id`, `location_id`, `name`).
