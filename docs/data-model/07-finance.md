# Finance

[Data model](../data-model.md), section 7. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## invoice

Request for payment. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `number` | text | yes | — | Assigned when issued |
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `order_id` | uuid | yes | — | → [`sales_order`](06-orders-and-scheduling.md#sales_order) |
| `kind` | text | no | — | One of `deposit`, `final`, `standalone` |
| `status` | text | no | `'draft'` | State of the [workflow](../state-machines.md#invoice): `draft`, `open`, `void`, `partially_paid`, `paid`, `uncollectible` |
| `issued_at` | timestamptz | yes | — | — |
| `due_at` | timestamptz | yes | — | — |
| `subtotal` | money | no | — | Minor units |
| `tax_total` | money | no | — | Minor units |
| `total` | money | no | — | Minor units |
| `balance` | money | no | — | Minor units |
| `currency` | char(3) | no | — | — |
| `pdf_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `sent_to` | text | yes | — | Address of the last email |
| `sent_at` | timestamptz | yes | — | — |
| `send_failed_at` | timestamptz | yes | — | — |
| `void_reason` | text | yes | — | — |

Rules: unique (`tenant_id`, `number`) where `number is not null`; index (`tenant_id`, `customer_id`); index (`tenant_id`, `status`, `due_at`); check `status in ('draft','void') or number is not null`; check `total >= 0`.

**Added in PILOT-B4.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `link_version` | integer | no | `1` | Raised to end the signed links of this record. See [PILOT-B4](../milestones/pilot/backend.md#pilot-b4-quotes) |

## invoice_line

Line of an invoice. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `invoice_id` | uuid | no | — | → [`invoice`](07-finance.md#invoice) |
| `position` | integer | no | — | — |
| `order_line_id` | uuid | yes | — | → [`order_line`](06-orders-and-scheduling.md#order_line) |
| `deposit_invoice_id` | uuid | yes | — | → [`invoice`](07-finance.md#invoice). Set on the line that subtracts a deposit |
| `catalog_item_id` | uuid | yes | — | → [`catalog_item`](05-catalog.md#catalog_item) |
| `description` | text | no | — | — |
| `quantity` | numeric(14,4) | no | — | — |
| `unit_price` | money | no | — | Minor units |
| `discount` | money | no | `0` | Minor units |
| `tax_rate` | numeric(7,6) | no | `0` | — |
| `total` | money | no | — | Minor units |

Rules: unique (`tenant_id`, `invoice_id`, `position`); check `deposit_invoice_id is not null or (quantity > 0 and unit_price >= 0 and discount between 0 and quantity * unit_price)`, named `line_amounts`. The line that subtracts a deposit is the only negative line.

## credit_note

Reduces an issued invoice. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `number` | text | no | — | — |
| `invoice_id` | uuid | no | — | → [`invoice`](07-finance.md#invoice) |
| `amount` | money | no | — | Minor units, tax included |
| `tax_total` | money | no | — | Part of `amount`, in the share of the invoice |
| `currency` | char(3) | no | — | — |
| `reason` | text | no | — | — |
| `issued_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `pdf_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |

Rules: unique (`tenant_id`, `number`); check `amount > 0 and tax_total between 0 and amount`.

## payment

Money received or attempted. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `order_id` | uuid | yes | — | → [`sales_order`](06-orders-and-scheduling.md#sales_order). Order for which money was taken before its invoice |
| `method` | text | no | — | One of `card`, `wallet`, `cash`, `check`, `bank` |
| `status` | text | no | `'pending'` | State of the [workflow](../state-machines.md#payment): `pending`, `authorized`, `succeeded`, `failed`, `cancelled`, `partially_refunded`, `refunded`, `disputed`, `charged_back` |
| `amount` | money | no | — | Minor units |
| `captured_amount` | money | no | `0` | Minor units |
| `currency` | char(3) | no | — | — |
| `collected_by_employee_id` | uuid | yes | — | → [`employee`](03-organisation-and-hr.md#employee) |
| `received_on` | date | no | — | Day on which the money arrived |
| `handed_over_at` | timestamptz | yes | — | Cash passed to the office |
| `provider` | text | yes | — | — |
| `provider_ref` | text | yes | — | — |
| `provider_account_ref` | text | yes | — | Tenant's connected account |
| `idempotency_key` | text | no | — | — |
| `failure_reason` | text | yes | — | — |
| `note` | text | yes | — | — |

Rules: unique (`tenant_id`, `idempotency_key`); unique (`tenant_id`, `provider`, `provider_ref`) where `provider_ref is not null`; index (`tenant_id`, `customer_id`, `created_at`); index (`tenant_id`, `order_id`); check `amount > 0 and captured_amount between 0 and amount`.

**Added in PILOT-B5.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `checkout_ref` | text | yes | — | Payment page at the provider |
| `checkout_expires_at` | timestamptz | yes | — | — |
| `checkout_invoice_id` | uuid | yes | — | → [`invoice`](07-finance.md#invoice). Invoice that the page was opened for |
| `dispute_reason` | text | yes | — | — |
| `dispute_due_at` | timestamptz | yes | — | Last day for an answer |

Rules: unique (`tenant_id`, `checkout_invoice_id`) where `status = 'pending' and checkout_invoice_id is not null`.

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `terminal_reader_ref` | text | yes | — | — |
| `geo` | point | yes | — | — |

## payment_allocation

Payment applied to an invoice. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `payment_id` | uuid | no | — | → [`payment`](07-finance.md#payment) |
| `invoice_id` | uuid | no | — | → [`invoice`](07-finance.md#invoice) |
| `amount` | money | no | — | Minor units |
| `reversed_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `invoice_id`); index (`tenant_id`, `payment_id`); check `amount > 0`.

## refund

Money returned. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `payment_id` | uuid | no | — | → [`payment`](07-finance.md#payment) |
| `invoice_id` | uuid | yes | — | → [`invoice`](07-finance.md#invoice) |
| `credit_note_id` | uuid | yes | — | → [`credit_note`](07-finance.md#credit_note) |
| `credit_note_wanted` | boolean | no | `false` | A credit note of the amount is made when the refund settles |
| `amount` | money | no | — | Minor units |
| `currency` | char(3) | no | — | — |
| `reason` | text | no | — | — |
| `provider` | text | yes | — | `stripe` for a card refund, set with `provider_ref` when the provider answered. Null for cash, check and bank transfer |
| `provider_ref` | text | yes | — | — |
| `idempotency_key` | uuid | no | — | The id of the refund. Sent with every request to the provider for this refund |
| `settled_at` | timestamptz | yes | — | — |
| `failed_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `payment_id`); unique (`tenant_id`, `idempotency_key`); unique (`tenant_id`, `provider`, `provider_ref`) where `provider_ref is not null`; check `amount > 0`; check `(provider is null) = (provider_ref is null)`.

## receipt

Digital receipt. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `payment_id` | uuid | no | — | → [`payment`](07-finance.md#payment) |
| `number` | text | no | — | — |
| `file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `sent_to` | text | yes | — | — |
| `sent_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `number`); unique (`tenant_id`, `payment_id`).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `signature_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |

## expense

Money spent. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `supplier_id` | uuid | yes | — | → [`supplier`](08-inventory-and-procurement.md#supplier) |
| `category_id` | uuid | no | — | → [`finance_category`](07-finance.md#finance_category) |
| `order_id` | uuid | yes | — | → [`sales_order`](06-orders-and-scheduling.md#sales_order) |
| `department_id` | uuid | yes | — | → [`department`](03-organisation-and-hr.md#department) |
| `amount` | money | no | — | Minor units |
| `tax_amount` | money | no | `0` | Minor units |
| `currency` | char(3) | no | — | — |
| `incurred_on` | date | no | — | — |
| `description` | text | yes | — | — |
| `receipt_file_id` | uuid | yes | — | → [`file_object`](15-shared-infrastructure.md#file_object) |
| `approved_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `approved_at` | timestamptz | yes | — | — |

Rules: index (`tenant_id`, `incurred_on`); check `amount > 0`.

## finance_category

Income and expense categories. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `kind` | text | no | — | One of `income`, `expense` |
| `name` | text | no | — | — |
| `external_account_code` | text | yes | — | — |

Rules: unique (`tenant_id`, `kind`, `name`).

## budget

Plan to compare with actuals. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `period_start` | date | no | — | — |
| `period_end` | date | no | — | — |
| `department_id` | uuid | yes | — | → [`department`](03-organisation-and-hr.md#department) |
| `currency` | char(3) | no | — | — |

Rules: unique (`tenant_id`, `period_start`, `department_id`).

## budget_line

Plan to compare with actuals. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `budget_id` | uuid | no | — | → [`budget`](07-finance.md#budget) |
| `category_id` | uuid | no | — | → [`finance_category`](07-finance.md#finance_category) |
| `amount` | money | no | — | Minor units |

Rules: unique (`tenant_id`, `budget_id`, `category_id`).

## bank_account

Imported bank activity. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `connection_id` | uuid | yes | — | → [`integration_connection`](12-automation-and-integrations.md#integration_connection). Null for CSV import |
| `name` | text | no | — | — |
| `masked_number` | text | no | — | Last four digits |
| `currency` | char(3) | no | — | — |
| `balance` | money | yes | — | Minor units |
| `balance_at` | timestamptz | yes | — | — |

## bank_transaction

Imported bank activity. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `account_id` | uuid | no | — | → [`bank_account`](07-finance.md#bank_account) |
| `external_id` | text | no | — | — |
| `booked_on` | date | no | — | — |
| `description` | text | no | — | — |
| `amount` | money | no | — | Negative for money out |
| `matched_type` | text | yes | — | One of `payment`, `expense`, `purchase_order`, `payout` |
| `matched_id` | uuid | yes | — | — |
| `matched_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |

Rules: unique (`tenant_id`, `account_id`, `external_id`); index (`tenant_id`, `booked_on`).
