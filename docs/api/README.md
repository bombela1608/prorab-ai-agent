# API

| File | Content |
|---|---|
| [graphql/staff/](graphql/staff/00-common.graphql) | Staff schema, split by area on top of `00-common.graphql` |
| [graphql/portal.graphql](graphql/portal.graphql) | Customer portal and customer app |
| [graphql/account.graphql](graphql/account.graphql) | Staff login before a company is chosen |
| [graphql/operator.graphql](graphql/operator.graphql) | Platform operator console |
| [openapi.yaml](openapi.yaml) | Public REST API, sign-in, chat widget, incoming webhooks |
| [permissions.md](permissions.md) | Permissions, default roles and the operations they open |

## Surfaces

| Surface | Address | Signed in by | Tenant from |
|---|---|---|---|
| Staff GraphQL | `https://app.<platform>/t/{slug}/graphql` | Session cookie | Slug, checked against membership |
| Staff GraphQL for machines | `https://api.<platform>/graphql` | API key | Key |
| Public REST | `https://api.<platform>/v1` | API key | Key |
| Portal GraphQL | `https://{tenant host}/graphql` | Customer session, or a signed link for one record | Hostname |
| Account GraphQL | `https://app.<platform>/account/graphql` | Session cookie | None |
| Operator GraphQL | `https://ops.<platform>/graphql` | Passkey of an operator | Argument, logged |
| Widget | `https://widget.<platform>/widget` | Visitor token | Widget key |
| Webhooks | `https://hooks.<platform>/hooks` | Provider signature | Account, number, mailbox or connection |

Staff and customers have separate schemas, so a staff field cannot reach a customer by mistake. Our web and mobile apps use GraphQL only. REST serves integrations that need simple calls.

## GraphQL conventions

- **Directives.** `@auth` names the permission. `@transition` names the event that the mutation sends to a [workflow](../state-machines.md). Events without a mutation come from timers, providers or other workflows. `@confirm` marks an operation that needs a confirmation of identity, from v1.0 on; the list is in [V1-B5](../milestones/v1.0/backend.md#v1-b5-second-factor-and-access-log).
- **Status values** are the automaton states in upper case.
- **Lists** return a connection with `first`, `after` and at most 100 nodes. `totalCount` is null when counting would be slow.
- **Expected failures** of a mutation are returned in `errors` of the payload with a stable `code` and, where one code has several causes, a `reason`. See [reasons](#reasons).
- **Top-level errors** are for everything else. `extensions.code` is `UNAUTHENTICATED`, `NOT_FOUND` for a company without access, `FORBIDDEN` or `VALIDATION` for a query, `RATE_LIMITED`, `NOT_IMPLEMENTED` or `INTERNAL`. `INTERNAL` never shows details.
- **Request id.** Every answer has the header `X-Request-Id`. Top-level errors repeat it in `extensions.requestId`. The same id is in the log, and it is the reference number that a page shows.
- **Scalars.** `DateTime` is ISO 8601 with `Z` or an offset, such as `2026-12-19T15:00:00Z`. A time without a zone is refused, because the server would read it in its own zone. `Date` is `YYYY-MM-DD`. `BigInt`, such as money in cents, is sent as a string; a JSON number is refused, because JSON rounds above 2^53.
- **Records outside the range.** A query for one record returns null. A mutation returns `NOT_FOUND`. An input field that names another record, such as `orderId`, needs that record in the person's range of its read permission. Otherwise it returns `VALIDATION` with `invalid`, as an unknown id does. A `subject` is the exception: it returns `NOT_FOUND`, as in **Subjects**.
- **Subjects.** An operation that takes a `subject` also needs the read permission of the subject type, and the record must be in the person's range of it. Otherwise it answers as for a record outside the range: a list is empty, one value is null, and a mutation returns `NOT_FOUND`. Adding a note, and adding or removing a file, also need the manage permission of the subject type, in its range. A file with the visibility `CUSTOMER` needs the same. The read permission of a type is the one of the query that reads such a record, such as `invoice` for `INVOICE` and `appointment` for `APPOINTMENT`. The manage permission is the one of the mutation that saves it, such as `invoiceSave`. A type without such operations has no subject operations yet, and is answered as not found.
- **Nested fields** follow the permission of the query that lists their type. Without it a list is empty and a single value is null. The names of employees and members are visible to every member of the company. Through `me`, every member also reads their own role with its permissions, and their own locations. The author of a quote reads its `approval` without `approval.read`.
- **Saving.** In an input, an absent field stays as it is and `null` clears it. A list replaces the whole list: rows with an `id` are changed, rows without one are added, missing rows are removed.
- **Allowed events.** `allowedEvents` lists the workflow events that this person can send now. It comes from the transition table and the permissions. Buttons use it. A guard can still refuse the event.
- **Order of lists.** Newest first. `leads` and `conversations` take `sort` to start with the oldest. Customers, employees, members and services are sorted by name, visits by start, unpaid invoices by due date.
- **Idempotency.** Every mutation requires the `Idempotency-Key` header, a UUID created by the client, and contains one operation. A repeated key with the same input returns the first answer. Only a successful answer is stored, in the same transaction as the change. So a person can correct a refused form and send it again with the same key. With other input it returns `CONFLICT`. Keys live for 24 hours; for transitions the key also becomes the `event_id`, which never expires. Events from providers use the id of their `inbound_event` row instead. Mutations of the account schema are the exception: they need the header, but their answer is not stored, because `idempotency_record` belongs to a company. [MVP-B3](../milestones/mvp/backend.md#mvp-b3-sign-up-and-sign-in) tells what a repeat does.
- **Concurrent edits.** `version` is the version the person saw. An older one returns `CONFLICT` with the reason `version_old`, together with the current record. Without `version` the check is skipped.
- **Our own apps** send only stored operations by hash. API keys may send any query within depth 10 and 1,000 cost points.
- **Live updates** are GraphQL subscriptions over server-sent events.
- **Evolution.** Fields are added freely. A removed field is first marked `@deprecated` for at least 6 months.

```graphql
mutation SubmitQuote($id: ID!, $version: Int) {
  quoteSubmit(id: $id, version: $version) {
    quote { id number status version approval { id expiresAt } }
    errors { code message field }
  }
}
```

A quote above the author's limit is not an error. It comes back with `status: PENDING_APPROVAL` and a filled `approval`.

```json
{
  "data": {
    "quoteSubmit": {
      "quote": null,
      "errors": [{ "code": "INVALID_TRANSITION", "message": "The quote is already accepted.", "field": null }]
    }
  }
}
```

### Reasons

`reason` is a stable word. The page takes its text from `errors.<reason>` in the message files. `message` is the same text in English, for logs and API users. A new reason is added here in the same pull request.

`details` holds the values that a text needs. Reasons without a row here have no `details`.

| Reason | `details` |
|---|---|
| `travel_time` | `neededMinutes`, `freeMinutes` |
| `skill_missing` | `skills`: names of the missing skills |
| `too_many` | `limit` |
| `too_many_attempts` | `minutes`: the wait, as `Retry-After` of a 429 gives it |
| `time_too_old` | `hours`: how far back a step of a visit may be reported |
| `currency_in_use` | `prices`, `leadsWithValue`, `orders`, `invoices`, `payments`: the counts of records with amounts |
| `country_in_use` | `issuedInvoices` |
| `purge_incomplete` | rows left by table |

| Code | Reason | Meaning |
|---|---|---|
| `VALIDATION` | `required`, `invalid`, `too_long`, `taken` | Field is empty, has a wrong form, is too long, or the value is in use |
| `VALIDATION` | `wrong_currency` | Amount is not in the currency of the company |
| `VALIDATION` | `wrong_sign_in` | The email or the password is wrong. The same for an unknown email |
| `VALIDATION` | `link_invalid` | The link of an email was used, is too old, or was replaced by a newer one |
| `VALIDATION` | `code_invalid` | The link or code of a customer's sign-in does not work: it is wrong, used, too old, or refused after 5 wrong codes |
| `VALIDATION` | `wrong_password` | The password is not the one of the sign-up whose link was pressed |
| `VALIDATION` | `password_short` | The password has fewer than 12 characters |
| `VALIDATION` | `terms_old` | The accepted version of the terms is not the current one |
| `VALIDATION` | `same_email` | The new email is the current one |
| `VALIDATION` | `after_midnight`, `ends_at_start`, `overlap` | An interval of opening hours goes past midnight, ends at its start, or overlaps another of the same day |
| `VALIDATION` | `date_taken` | A date of opening hours has two special days |
| `VALIDATION` | `archived` | The service is archived. A new line, a new order or a price check cannot have it; a line that has it already keeps it |
| `VALIDATION` | `not_positive`, `too_high` | A quantity or an amount is not above zero, or a discount is more than the price of its line |
| `VALIDATION` | `shift_overlap` | The employee has another shift at this time |
| `VALIDATION` | `postal_code_taken` | Another location lists these postal codes; `details.postalCodes` names them |
| `VALIDATION` | `not_supported` | A travel fee other than zero: travel fees are not charged yet |
| `VALIDATION` | `more_than_left` | A refund is more than is left of its payment, or of the money of its payment on the invoice; a credit note is more than the total minus earlier credit notes |
| `VALIDATION` | `other_order` | `paymentAllocate` names an invoice of another order than the one the money was taken for |
| `VALIDATION` | `invoice_required` | The payment of a refund is on several invoices, and its credit is not enough. Name the invoice |
| `VALIDATION` | `billed` | The line is on an invoice: it cannot be removed, and its quantity, price and discount cannot change until the invoice is voided |
| `VALIDATION` | `currency_changed` | The currency of the company changed since the order was made, so it takes no new prices |
| `VALIDATION` | `other_customer`, `lead_closed` | The lead of a new order belongs to another customer, or is closed already |
| `VALIDATION` | `before_hired` | The last day of an employee is before their first |
| `VALIDATION` | `country_mismatch` | The address of a new company is not in its country |
| `VALIDATION` | `conflicting`, `use_complete` | A task names a record and clears it at once, or is finished through `taskSave` instead of `taskComplete` |
| `VALIDATION` | `topic_unknown`, `channel_not_offered` | A notification setting names a topic the member does not have, or a channel staff do not get |
| `RATE_LIMITED` | `proof_needed` | A new chat session needs a proof of work. The problem has `challenge` with `challenge` and `bits` |
| `RATE_LIMITED` | `person_only` | The chat of the company is above its hourly messages. It offers only the button for a person |
| `RATE_LIMITED` | `too_many_attempts` | Too many wrong sign-ins or current passwords, or too many email changes or attempts to create a company. The page shows the minutes to wait |
| `VALIDATION` | `time_future`, `time_too_old` | `occurredAt` is outside the allowed time, or `receivedOn` of a payment is after today |
| `CONFLICT` | `version_old` | The record was changed in the meantime. The payload has the current one |
| `CONFLICT` | `key_reused` | The idempotency key was used with another input |
| `CONFLICT` | `event_id_reused` | An event id, such as the key of a transition, was used for another event of the record |
| `CONFLICT` | `secret_shown` | The first answer held a secret that is shown only once. Create a new one |
| `CONFLICT` | `time_taken` | An employee is not free at this time |
| `CONFLICT` | `customer_known` | Phone or email belongs to another customer. The payload has this customer, if the person may see them |
| `CONFLICT` | `already_member` | The email is already invited or a member |
| `CONFLICT` | `employee_linked` | The employee already has a login |
| `CONFLICT` | `taken_by_other` | Another member has this conversation. The payload has it |
| `CONFLICT` | `conversation_has_lead` | The conversation of a new lead has a lead already. The payload has that lead, if the person may see it |
| `CONFLICT` | `import_running` | Another import of the company has not finished |
| `CONFLICT` | `signed_in` | The browser has a session of a real login. The demo does not replace it |
| `INVALID_TRANSITION` | — | The event is not allowed in the current status. The payload has the current record |
| `GUARD_FAILED` | `last_owner`, `last_location` | The last one must stay |
| `GUARD_FAILED` | `company_closing` | The company is closing or closed, so its details do not change |
| `GUARD_FAILED` | `messages_off` | Messages to customers are off for the company (`messages.send`), so no reminder is sent |
| `GUARD_FAILED` | `currency_in_use`, `country_in_use` | The currency cannot change once amounts exist, nor the country once invoices are issued. The company needs a new workspace |
| `GUARD_FAILED` | `need_missing`, `contact_missing` | The lead has no need, or no phone and email |
| `GUARD_FAILED` | `reason_missing` | A lost lead, a declined order, an order cancelled by the company and a written-off invoice need a reason; "not a request" needs spam, duplicate or not served |
| `GUARD_FAILED` | `customer_in_use` | The customer has open orders or unpaid invoices |
| `GUARD_FAILED` | `customer_merged` | The customer was merged into another one: no new order, quote, invoice, payment or lead for it, and no merge again (#557). `details` has `mergedIntoId`, the customer that stays, and its name as `customer` if the person may read it |
| `GUARD_FAILED` | `visit_missing` | The order has no held visit |
| `GUARD_FAILED` | `visit_running` | A visit of the order has started and is not finished |
| `GUARD_FAILED` | `hold_expired` | The held time is no longer kept |
| `GUARD_FAILED` | `outside_hours`, `time_off`, `time_past`, `employee_left` | The visit cannot be at this time or with this employee |
| `GUARD_FAILED` | `too_early` | The customer cannot be absent before the visit starts |
| `GUARD_FAILED` | `address_missing` | The location has no address, so no invoice can be issued |
| `GUARD_FAILED` | `total_not_positive` | The invoice has no lines or its total is zero |
| `GUARD_FAILED` | `order_cancelled` | The order of the draft is cancelled; the draft can only be thrown away |
| `GUARD_FAILED` | `has_payments` | The invoice has payments and cannot be voided |
| `GUARD_FAILED` | `amount_too_high` | More than the balance of the invoice or order, or deposits that would reach the total of the order |
| `GUARD_FAILED` | `not_refundable` | Only a payment that came in, and is not refunded in full, can be refunded |
| `GUARD_FAILED` | `travel_time`, `skill_missing` | Too little time to travel, or no employee of the visit has a needed skill |
| `GUARD_FAILED` | `outside_area` | No location serves this postal code online |
| `GUARD_FAILED` | `price_on_request` | The service has no price and cannot be booked online |
| `GUARD_FAILED` | `too_late` | The customer can no longer move or cancel this visit |
| `GUARD_FAILED` | `quote_expired`, `quote_replaced` | The quote can no longer be accepted |
| `GUARD_FAILED` | `own_quote`, `above_limit` | The person wrote the quote, or their own limit does not cover it |
| `APPROVAL_REQUIRED` | `above_limit` | A price or discount on an order or invoice is above the limit of the person. Someone whose limit covers it makes the change |
| `GUARD_FAILED` | `deposit_unpaid` | The order has an open deposit invoice |
| `GUARD_FAILED` | `deposit_billed` | A credit note, or a refund with one, on a deposit whose order has an issued final invoice, which already subtracts it |
| `GUARD_FAILED` | `card_payment` | A card payment is given back with a refund, not taken back |
| `GUARD_FAILED` | `not_refundable` | Only a payment that is `SUCCEEDED` or `PARTIALLY_REFUNDED` can be refunded |
| `GUARD_FAILED` | `not_connected` | Stripe does not accept payments for this company |
| `GUARD_FAILED` | `stage_needed` | It is the last stage for this status |
| `GUARD_FAILED` | `email_missing` | No address is given and the customer has none |
| `GUARD_FAILED` | `file_not_ready` | The file is not uploaded |
| `GUARD_FAILED` | `file_deleted` | The file of a document for AI is deleted, so it cannot be read again |
| `CONFLICT` | `export_running` | Another export of the company has not finished |
| `GUARD_FAILED` | `plan_too_small` | The use is above a limit of the chosen plan |
| `GUARD_FAILED` | `last_factor`, `last_sign_in` | The last second factor of an owner or admin, or the last way to sign in, must stay |
| `GUARD_FAILED` | `too_many` | The fixed number of records of this kind is reached |
| `GUARD_FAILED` | `workflow_invalid` | The draft has problems. The payload has them |
| `GUARD_FAILED` | `ai_off` | AI does not answer for this company now, so the conversation stays with a person |
| `GUARD_FAILED` | `window_open` | The waiting time is not over yet, such as the 72 hours in which a resolved conversation can be continued |
| `FORBIDDEN` | `spam` | The conversation of this visitor was marked as spam. The widget answers `403` |
| `GUARD_FAILED` | `not_verified` | The chat needs a new code before it shows or changes own visits |
| `GUARD_FAILED` | `subscription_running` | A contract cannot start while the company pays for a plan |
| `FORBIDDEN` | `confirm_identity` | The person must confirm who they are, then the same request works |
| `FORBIDDEN` | `support_view` | Support can look but not change |
| `FORBIDDEN` | `owner_only` | Only an owner makes, changes or removes an owner |
| `FORBIDDEN` | `role_beyond_rights` | A person limited to locations gives only a role within their own rights: no permission they lack, no scope wider than theirs (#128) |
| `LIMIT_REACHED` | `staff_users`, `integrations`, `lead_sources`, `workflow_editor` | The plan does not allow more of this feature |
| `READ_ONLY` | `read_only`, `suspended`, `closing` | Status of the company |
| `READ_ONLY` | `demo` | The demo company cannot be changed |
| `GUARD_FAILED` | `file_refused` | The content does not match the allowed types, or the file is too large |
| `GUARD_FAILED` | `hold_kept`, `invitation_sent_again`, `not_replaced` | Only the worker meets these: a timer finds the hold renewed, the invitation sent again, or no newer version of a document |
| `GUARD_FAILED` | `platform_hold`, `legal_hold`, `purge_incomplete` | Only the deletion of a company meets these: a hold stops it, or rows or files are left. `details` of `purge_incomplete` counts them by table |

## REST conventions

- Names are `snake_case`. Times are RFC 3339 in UTC. Money is `{ "amount": "14000", "currency": "USD" }` in minor units.
- Changes require `Idempotency-Key`, with the same rules as GraphQL.
- Lists use `cursor` and `limit`, and return `data`, `next_cursor` and `has_more`.
- Errors use `application/problem+json` with the same codes as GraphQL.

| HTTP | Codes |
|---|---|
| 400 | `VALIDATION` |
| 401 | Not signed in |
| 403 | `FORBIDDEN`, `LIMIT_REACHED`, `READ_ONLY` |
| 404 | `NOT_FOUND`, also for records of another tenant |
| 409 | `CONFLICT`, `INVALID_TRANSITION`, `GUARD_FAILED`, `APPROVAL_REQUIRED` |
| 429 | `RATE_LIMITED`, with `Retry-After` |
| 501 | `NOT_IMPLEMENTED`, for paths of later phases |

Breaking changes create `/v2`. `/v1` then stays for at least 12 months.

## Chat widget

The [widget paths](openapi.yaml) are used only by our own chat. They follow the REST conventions with one difference: `client_id` in the body takes the place of `Idempotency-Key`.

The paths answer only on the hostname `widget.<platform>`, and that host answers nothing else: there, pages, GraphQL and `/health` are 404, while the application host answers 404 for `/widget*`, `/frame` and `/chat/` (`hostServes` in `src/platform/hosts.ts`, called by `src/proxy.ts`). `GET /widget/messages` with `cursor` returns the messages after that one, oldest first, so the browser loads what it missed after a lost connection.

`GET /widget/stream` sends server-sent events. Each names one message. The browser then loads it with `GET /widget/messages`. A comment line every 15 seconds keeps the stream open.

```text
event: message
data: {"id":"0197c1e2-7a10-7c3e-9a51-3f0c2a6b1d11"}
```

## Events

Every transition publishes `<machine>.<event>`, for example `quote.accepted` or `invoice.issued`. The machine is the table name. A new record publishes `<machine>.created`, with `from` empty. Outgoing webhooks, workflows, live updates and analytics use the same events.

```json
{
  "id": "0197c1e2-7a10-7c3e-9a51-3f0c2a6b1d11",
  "type": "quote.accepted",
  "tenant_id": "0197a000-1111-7000-8000-000000000001",
  "occurred_at": "2026-06-12T10:15:00Z",
  "entity": { "type": "quote", "id": "0197c1d0-2222-7000-8000-000000000002" },
  "data": { "from": "sent", "to": "accepted", "actor": { "type": "customer" }, "number": "Q-208" }
}
```

Delivery is at least once and may be out of order between records. Receivers deduplicate by `id` and read the current state from the API when order matters. Events carry ids and status, not personal data.

## Order of building

Each staff schema file depends only on files with a lower number.
