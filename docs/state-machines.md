# Workflows as finite automata

References: [roadmap](roadmap.md), [data model](data-model.md), [multi-tenancy](multi-tenancy.md).

## Formal definition

Each workflow is a deterministic finite automaton extended with guards and effects: `M = (S, Σ, G, A, δ, s₀, F)`.

| Symbol | Meaning |
|---|---|
| `S` | Finite set of states, stored in the `status` column |
| `Σ` | Events: a command from a person or AI, a message from an external system, or a timer |
| `G` | Guards: conditions on stored data that have no side effects |
| `A` | Effects: what happens because of the transition |
| `δ : S × Σ × G → S × A` | Transition function, given by each table |
| `s₀ ∈ S` | Initial state |
| `F ⊆ S` | Accepting states, where the workflow may validly end |

- **Deterministic.** When several rows share a state and an event, their guards exclude each other, so at most one applies.
- **Partial.** A state and event pair with no row, or with no guard that holds, is rejected. Nothing changes and the caller gets an error naming the current state.
- **Accepting is not always final.** Some accepting states have a way out, for example a lost lead can be reopened. The diagram draws an arrow to the end marker only where nothing can follow.
- **Self-transitions count.** They keep the state but still record history and run effects.

## Execution rules

1. One transition is one database transaction, inside the tenant's context: lock the row, check the guard, update `status` and `version`, insert `state_transition`, insert `outbox_event`.
2. Effects that protect a rule, such as holding a slot, run in that transaction. Effects that leave the system, such as messages and payments, run afterwards in the worker and may be repeated.
3. Every event has an `event_id`. A repeated event is recognised from `state_transition` and returns the earlier result, so duplicate webhooks and double clicks are harmless. The row is locked before the `event_id` is looked up, so two sends of one id wait for each other. An `event_id` used before for another event of the record is refused with `CONFLICT` `event_id_reused` (#137).
4. Timers are events too. A timer is checked against the current state when it fires, so a late one is rejected rather than applied. If an effect of a timer's transition refuses, the transition is rolled back, the timer is marked done, and the refusal is logged and reported once; other errors are tried again (#137).
5. Machines communicate only through events. No machine writes another machine's status. If the other record must change together with the first, its event is sent through `transition` in the same transaction. If it is refused there, nothing is saved.
6. AI issues the same events as people, under its own permissions. Where a guard requires approval, AI cannot approve its own request.
7. Every transition needs the tenant to be `active`. Until v1.0 this holds only in part (#346): staff of a `closing` company can only read, its chat goes away, and no email goes to its customers or to people it invites. Timers and events still run while it is `closing`, so a closing that is undone leaves the company consistent. In `purging` and `deleted` only the steps of the company itself run (#325). From v1.0 there are exceptions: the tenant, subscription and membership workflows, facts reported by providers such as a captured payment or a settled refund, and cancellations caused by losing access.
8. Nobody approves what they made. The approver of a quote, a purchase order, an expense or a knowledge document version is never its author or uploader. The approver of a step of a workflow run is never the person who published the workflow. The guard of each `approved` event checks this.
9. Creating a record that has a status writes a `state_transition` with an empty `from_state` and the event `created`, and publishes `<table>.created`. This event is in no table below, because it is the same for every workflow.

Durations such as "72 hours" are proposed defaults. They are constants in the code until a company needs its own value.

## Phases

The tables below describe the finished workflows. Each phase of the [roadmap](roadmap.md) uses the part listed here. Events outside that part are refused.

| Workflow | Column | Starts in | Part used first |
|---|---|---|---|
| [Tenant](#tenant) | `tenant.status` | MVP | `provisioning` to `active`, and deletion on request through `closing` and `purging` to `deleted`, which support starts (MVP-I5). The rest in v1.0, without `setup_abandoned`, because a company is created in one transaction until it can have its own database |
| [Subscription](#subscription) | `subscription.status` | v1.0 | Full |
| [Membership](#membership) | `membership.status` | MVP | Full |
| [Conversation](#conversation) | `conversation.status` | Pilot | Without `queue_sla_breached` and `assignee_unavailable`, which follow in v1.0 |
| [Lead](#lead) | `lead.status` | MVP | Without `quoted`, which follows in the pilot, and without `sla_breached`, which follows in v1.0 |
| [Quote](#quote) | `quote.status` | Pilot | Full |
| [Order](#order) | `sales_order.status` | MVP | Without hold and rework, which follow in the pilot |
| [Appointment](#appointment) | `appointment.status` | MVP | Full |
| [Invoice](#invoice) | `invoice.status` | MVP | Without write-off, which follows in the pilot |
| [Payment](#payment) | `payment.status` | MVP | Payments entered by hand: `pending`, `succeeded`, `failed`. Cards in the pilot, without `authorized` |
| [Purchase order](#purchase-order) | `purchase_order.status` | Later | — |
| [Production order](#production-order) | `production_order.status` | Later | — |
| [Workflow run](#workflow-run) | `workflow_run.status` | v1.0 | Full |
| [Anomaly](#anomaly) | `anomaly.status` | Later | — |
| [Knowledge document version](#knowledge-document-version) | `knowledge_document_version.status` | Pilot | Published without review. `in_review` in v1.0 |
| [Integration connection](#integration-connection) | `integration_connection.status` | Pilot | Stripe only. Other systems in v1.0 |

### MVP transitions

A row of a workflow table belongs to the MVP if its event and both of its statuses are listed here and it is not under "Except". `npm run check` reads this table. It compares status, event and next status of each row with the code, and the number of rows for each status and event.

| Workflow | Statuses | Events | Except |
|---|---|---|---|
| Tenant | `provisioning`, `active`, `closing`, `purging`, `deleted` | `provisioned`, `closure_requested`, `closure_cancelled`, `window_elapsed`, `purge_completed` | — |
| Membership | `invited`, `active`, `suspended`, `removed` | `owner_created`, `invitation_accepted`, `invitation_revoked`, `invitation_expired`, `access_suspended`, `access_restored`, `member_removed`, `reinvited` | — |
| Lead | `new`, `contacted`, `qualified`, `won`, `lost`, `disqualified` | `contact_made`, `qualified`, `order_created`, `lead_lost`, `disqualified`, `reopened` | — |
| Order | `requested`, `confirmed`, `in_progress`, `completed`, `closed`, `cancelled` | `confirmed`, `declined`, `request_expired`, `customer_cancelled`, `work_started`, `work_completed`, `business_cancelled`, `settled` | `confirmed` `customer_cancelled` `confirmed` |
| Appointment | `held`, `scheduled`, `en_route`, `arrived`, `in_progress`, `completed`, `incomplete`, `no_show`, `cancelled` | `confirmed`, `hold_expired`, `rescheduled`, `reassigned`, `departed`, `arrived`, `started`, `finished`, `return_needed`, `customer_absent`, `cancelled` | — |
| Invoice | `draft`, `open`, `partially_paid`, `paid`, `void` | `issued`, `discarded`, `due_date_passed`, `balance_changed`, `voided` | — |
| Payment | `pending`, `succeeded`, `failed` | `recorded_offline`, `payment_returned` | — |

### Pilot transitions

From the pilot on, this table takes the place of the [MVP transitions](#mvp-transitions) for the workflows that it lists. The other workflows keep their row there. It is read and checked in the same way.

| Workflow | Statuses | Events | Except |
|---|---|---|---|
| Conversation | `received`, `ai_active`, `human_queued`, `waiting_customer`, `resolved`, `human_active`, `closed` | `routed`, `ai_replied`, `handoff_required`, `goal_completed`, `customer_message`, `staff_accepted`, `staff_replied`, `returned_to_ai`, `staff_resolved`, `idle_elapsed`, `reopen_window_elapsed`, `marked_spam` | — |
| Lead | `new`, `contacted`, `qualified`, `quoted`, `won`, `lost`, `disqualified` | `contact_made`, `qualified`, `quote_sent`, `quote_closed`, `quote_accepted`, `order_created`, `lead_lost`, `disqualified`, `reopened` | — |
| Quote | `draft`, `pending_approval`, `sent`, `accepted`, `declined`, `expired`, `superseded`, `withdrawn` | `submitted`, `approved`, `rejected`, `viewed`, `accepted`, `declined`, `validity_elapsed`, `revised`, `withdrawn` | — |
| Order | `requested`, `confirmed`, `in_progress`, `on_hold`, `completed`, `closed`, `cancelled` | `confirmed`, `declined`, `request_expired`, `customer_cancelled`, `work_started`, `hold_placed`, `hold_released`, `work_completed`, `rework_opened`, `business_cancelled`, `settled` | — |
| Invoice | `draft`, `open`, `partially_paid`, `paid`, `void`, `uncollectible` | `issued`, `discarded`, `due_date_passed`, `balance_changed`, `voided`, `written_off` | — |
| Payment | `pending`, `succeeded`, `failed`, `cancelled`, `partially_refunded`, `refunded`, `disputed`, `charged_back` | `captured`, `recorded_offline`, `declined`, `cancelled`, `payment_returned`, `refund_settled`, `dispute_opened`, `dispute_won`, `dispute_lost` | — |
| Knowledge document version | `uploaded`, `processing`, `published`, `archived`, `failed` | `scan_passed`, `scan_failed`, `indexed`, `indexing_failed`, `retried`, `replaced`, `withdrawn` | — |
| Integration connection | `authorizing`, `connected`, `needs_reauth`, `disconnected` | `authorized`, `authorization_failed`, `credentials_rejected`, `disconnected` | — |

| Timer of the pilot | Started by | Sends |
|---|---|---|
| Conversation without an answer | Answer of AI | `conversation.idle_elapsed` after 30 minutes |
| Conversation can be continued | Conversation resolved | `conversation.reopen_window_elapsed` after 72 hours |
| Quote valid until | Quote sent | `quote.validity_elapsed` at the end of its last day |
| Stripe form not finished | Connection created | `integration_connection.authorization_failed` after 30 days |

Reminders and payment pages that close are jobs of their story. They change no status by themselves.

### v1.0 transitions

From v1.0 on, this table takes the place of the [pilot transitions](#pilot-transitions) for the workflows that it lists. The other workflows keep their row there, or in the MVP. It is read and checked in the same way.

| Workflow | Statuses | Events | Except |
|---|---|---|---|
| Tenant | `provisioning`, `active`, `read_only`, `suspended`, `closing`, `purging`, `deleted` | `provisioned`, `access_lost`, `access_regained`, `platform_suspended`, `reinstated`, `closure_requested`, `retention_elapsed`, `closure_cancelled`, `window_elapsed`, `purge_completed` | — |
| Subscription | `trialing`, `active`, `past_due`, `cancelling`, `expired`, `cancelled` | `plan_purchased`, `trial_ended`, `cancel_requested`, `renewal_paid`, `plan_changed`, `renewal_failed`, `payment_recovered`, `grace_elapsed`, `cancel_reverted`, `period_ended` | — |
| Conversation | `received`, `ai_active`, `human_queued`, `waiting_customer`, `resolved`, `human_active`, `closed` | `routed`, `ai_replied`, `handoff_required`, `goal_completed`, `customer_message`, `staff_accepted`, `staff_replied`, `returned_to_ai`, `staff_resolved`, `idle_elapsed`, `reopen_window_elapsed`, `marked_spam`, `queue_sla_breached`, `assignee_unavailable` | — |
| Lead | `new`, `contacted`, `qualified`, `quoted`, `won`, `lost`, `disqualified` | `contact_made`, `qualified`, `quote_sent`, `quote_closed`, `quote_accepted`, `order_created`, `lead_lost`, `disqualified`, `reopened`, `sla_breached` | — |
| Workflow run | `queued`, `running`, `waiting`, `awaiting_approval`, `succeeded`, `failed`, `cancelled` | `picked_up`, `step_succeeded`, `step_failed`, `wait_started`, `resumed`, `approval_requested`, `approved`, `rejected`, `approval_expired`, `retried`, `cancelled` | — |
| Knowledge document version | `uploaded`, `processing`, `in_review`, `published`, `archived`, `failed` | `scan_passed`, `scan_failed`, `indexed`, `indexing_failed`, `retried`, `approved`, `rejected`, `replaced`, `withdrawn` | — |
| Integration connection | `authorizing`, `connected`, `degraded`, `needs_reauth`, `disconnected` | `authorized`, `authorization_failed`, `sync_succeeded`, `sync_failed`, `credentials_rejected`, `disconnected` | — |

| Timer of v1.0 | Started by | Sends |
|---|---|---|
| Trial | Subscription created | `subscription.trial_ended` after 14 days |
| Unpaid plan | Renewal failed | `subscription.grace_elapsed` after 14 days |
| End of the paid period | Plan cancelled | `subscription.period_ended` at the end of the period |
| End of a contract | Contract activated | `subscription.renewal_failed` at the end of its last day |
| Read-only company | Access lost | `tenant.retention_elapsed` after 90 days |
| Closing company | Closing started | `tenant.window_elapsed` after 30 days |
| First answer to a lead | Lead created in a stage with a limit | `lead.sla_breached` after the limit, in opening hours |
| Waiting conversation | Conversation waits for a person | `conversation.queue_sla_breached` after 15 minutes, in opening hours |
| Silent assignee | Message of the customer | `conversation.assignee_unavailable` after 30 minutes without an answer, in opening hours |
| Wait in a workflow | `wait_started`, `step_failed` | `workflow_run.resumed` at `resume_at` |
| Approval in a workflow | `approval_requested` | `workflow_run.approval_expired` after 7 days |
| Connection not finished | Connection created | `integration_connection.authorization_failed` after 1 hour, for Stripe after 30 days |

## How the machines work together

A booking made in the chat. In the MVP, staff do the part of the conversation; from the order on, the path is the same. The two steps of the lead happen only if the conversation had made a lead before the booking.

```mermaid
sequenceDiagram
  actor C as Customer
  participant V as Conversation
  participant L as Lead
  participant O as Order
  participant A as Appointment
  participant I as Invoice
  participant P as Payment
  C->>V: message
  V->>V: routed, then ai_active
  V->>L: create, then qualified
  V->>A: create as held
  V->>O: create as requested
  O->>L: order_created, then won
  O->>A: confirmed, then scheduled
  V->>V: goal_completed, then resolved
  A->>O: work_started, then in_progress
  A->>O: fulfilled quantity, then work_completed
  O->>I: create, then issued
  C->>P: pays, then captured
  P->>I: balance_changed, then paid
  I->>O: settled, then closed
```

## Tenant

Column: `tenant.status`. The life of a company on the platform. Only `active` allows changes to business data; `read_only` still allows viewing, export and paying.

```mermaid
stateDiagram-v2
  [*] --> provisioning
  provisioning --> active: provisioned
  provisioning --> purging: setup_abandoned
  active --> read_only: access_lost
  read_only --> active: access_regained
  active --> suspended: platform_suspended
  read_only --> suspended: platform_suspended
  suspended --> active: reinstated
  suspended --> read_only: reinstated
  active --> closing: closure_requested
  read_only --> closing: closure_requested / retention_elapsed
  suspended --> closing: closure_requested
  closing --> active: closure_cancelled
  closing --> read_only: closure_cancelled
  closing --> suspended: closure_cancelled
  closing --> purging: window_elapsed
  purging --> deleted: purge_completed
  deleted --> [*]
```

Initial state: `provisioning`. Accepting states: `deleted`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `provisioning` | `provisioned` | — | `active` | Owner, roles and first location exist; from v1.0 the trial starts |
| `provisioning` | `setup_abandoned` | Not finished in 24 hours | `purging` | Remove partial data |
| `active` | `access_lost` | Subscription became expired or cancelled | `read_only` | Stop AI agents, workflows and bookings; notify owner |
| `active` | `platform_suspended` | Abuse, fraud or security incident | `suspended` | Set platform hold; block sign-in and API |
| `active` | `closure_requested` | Owner, re-authenticated | `closing` | Offer full export; start the 30-day window |
| `purging` | `purge_completed` | Every store confirmed | `deleted` | Keep only a tombstone and required billing records |
| `read_only` | `access_regained` | A subscription grants access | `active` | Resume agents and workflows |
| `read_only` | `platform_suspended` | Abuse, fraud or security incident | `suspended` | Set platform hold; block sign-in and API |
| `read_only` | `closure_requested` | Owner, re-authenticated | `closing` | Offer full export; start the 30-day window |
| `read_only` | `retention_elapsed` | 90 days in `read_only`, owner warned | `closing` | Start the 30-day window |
| `suspended` | `reinstated` | Subscription grants access | `active` | Clear platform hold |
| `suspended` | `reinstated` | Subscription does not grant access | `read_only` | Clear platform hold |
| `suspended` | `closure_requested` | Asked by one operator with `close`, approved by another | `closing` | Keep platform hold; start the 30-day window |
| `closing` | `closure_cancelled` | No platform hold, subscription grants access | `active` | — |
| `closing` | `closure_cancelled` | No platform hold, no access granted | `read_only` | — |
| `closing` | `closure_cancelled` | Platform hold set | `suspended` | — |
| `closing` | `window_elapsed` | No legal hold | `purging` | Delete from every store listed in multi-tenancy |

## Subscription

Column: `subscription.status`. Commercial state, separate from tenant status. `trialing`, `active`, `past_due` and `cancelling` grant access. A company that returns after `expired` or `cancelled` gets a new subscription row. It is created with `trial_ends_at` in the past, and `plan_purchased` follows in the same transaction, so there is no second trial.

`access_lost` is sent to the tenant only if the tenant is `active`, and `access_regained` only if it is `read_only`. So a subscription can always end, also when the tenant is already `suspended` or `closing`. `closure_requested` sends `cancel_requested` to a subscription that is `active` or `past_due`. `closure_cancelled` sends `cancel_reverted` if it is still `cancelling`.

```mermaid
stateDiagram-v2
  [*] --> trialing
  trialing --> active: plan_purchased
  trialing --> expired: trial_ended
  trialing --> cancelled: cancel_requested
  active --> active: renewal_paid / plan_changed
  active --> past_due: renewal_failed
  past_due --> active: payment_recovered
  past_due --> expired: grace_elapsed
  past_due --> cancelled: cancel_requested
  active --> cancelling: cancel_requested
  cancelling --> active: cancel_reverted
  cancelling --> cancelled: period_ended
  expired --> [*]
  cancelled --> [*]
```

Initial state: `trialing`. Accepting states: `expired`, `cancelled`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `trialing` | `plan_purchased` | Payment method accepted or contract signed | `active` | Apply plan entitlements |
| `trialing` | `trial_ended` | No plan purchased | `expired` | Emit `access_lost` to the tenant |
| `trialing` | `cancel_requested` | — | `cancelled` | Emit `access_lost` to the tenant |
| `active` | `renewal_paid` | — | `active` | Advance the period |
| `active` | `plan_changed` | Current usage fits the new limits | `active` | Prorate; replace entitlements |
| `active` | `renewal_failed` | Payment failed, or a contract ended | `past_due` | Retry payment; notify owner |
| `active` | `cancel_requested` | — | `cancelling` | Access continues to the end of the period |
| `past_due` | `payment_recovered` | Renewal paid, or a plan bought after a contract | `active` | Advance the period |
| `past_due` | `grace_elapsed` | 14 days unpaid | `expired` | Emit `access_lost` to the tenant |
| `past_due` | `cancel_requested` | — | `cancelled` | Emit `access_lost` to the tenant |
| `cancelling` | `cancel_reverted` | — | `active` | — |
| `cancelling` | `period_ended` | — | `cancelled` | Emit `access_lost` to the tenant |

## Membership

Column: `membership.status`. How staff join and leave a company.

```mermaid
stateDiagram-v2
  [*] --> invited
  invited --> active: owner_created / invitation_accepted
  invited --> removed: invitation_revoked / invitation_expired
  active --> suspended: access_suspended
  suspended --> active: access_restored
  active --> removed: member_removed
  suspended --> removed: member_removed
  removed --> invited: reinvited
```

Initial state: `invited`. Accepting states: `removed`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `invited` | `owner_created` | Sent by provisioning for the person who signed up, email verified | `active` | Assign the owner role; set `is_owner` |
| `invited` | `invitation_accepted` | Token valid, email verified, seat available | `active` | Link to employee |
| `invited` | `invitation_revoked` | — | `removed` | Invalidate token |
| `invited` | `invitation_expired` | 7 days passed, by the newest timer: sending the invitation again ends the older timers | `removed` | — |
| `active` | `access_suspended` | Not the last owner | `suspended` | Access to this company ends with the next request; close live subscriptions of the membership. Sessions stay, because a staff session is shared by all companies of the login |
| `active` | `member_removed` | Not the last owner | `removed` | Access to this company ends with the next request; close live subscriptions of the membership; reassign open tasks and leads |
| `removed` | `reinvited` | A role is given. Only an owner gives the owner role | `invited` | Set the role; clear `is_owner`; send new token |
| `suspended` | `access_restored` | Seat available | `active` | — |
| `suspended` | `member_removed` | — | `removed` | Reassign open tasks and leads |

## Conversation

Column: `conversation.status`. Intake across chat, phone, SMS, email and messengers. AI answers first where it is allowed to, and a person can always take over.

```mermaid
stateDiagram-v2
  [*] --> received
  received --> ai_active: routed
  received --> human_queued: routed
  ai_active --> waiting_customer: ai_replied
  ai_active --> human_queued: handoff_required
  ai_active --> resolved: goal_completed
  ai_active --> ai_active: customer_message
  waiting_customer --> ai_active: customer_message
  waiting_customer --> resolved: idle_elapsed / goal_completed
  waiting_customer --> human_queued: handoff_required
  ai_active --> human_active: staff_accepted
  waiting_customer --> human_active: staff_accepted
  human_queued --> human_active: staff_accepted
  human_queued --> human_queued: customer_message / queue_sla_breached
  human_active --> human_active: customer_message / staff_replied / staff_accepted
  human_active --> waiting_customer: returned_to_ai
  human_active --> human_queued: assignee_unavailable
  human_queued --> resolved: staff_resolved
  human_active --> resolved: staff_resolved
  resolved --> ai_active: customer_message
  resolved --> human_queued: customer_message / handoff_required
  resolved --> closed: reopen_window_elapsed
  received --> closed: marked_spam
  ai_active --> closed: marked_spam
  waiting_customer --> closed: marked_spam
  human_queued --> closed: marked_spam
  human_active --> closed: marked_spam
  closed --> [*]
```

Initial state: `received`. Accepting states: `closed`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `received` | `routed` | AI agent enabled and within its hours | `ai_active` | Start AI run |
| `received` | `routed` | AI disabled or outside its hours | `human_queued` | Notify team; send expected reply time; create handoff if the customer asked for a person |
| `received` | `marked_spam` | — | `closed` | Block sender |
| `ai_active` | `ai_replied` | Confidence at or above threshold, answer grounded | `waiting_customer` | Send reply; save citations |
| `ai_active` | `handoff_required` | Low confidence, complaint, request for a person, or tool failure | `human_queued` | Create handoff with transcript summary |
| `ai_active` | `goal_completed` | Request fulfilled, such as a booking | `resolved` | Send confirmation |
| `ai_active` | `customer_message` | — | `ai_active` | Add to context; restart AI run |
| `ai_active` | `staff_accepted` | Member has permission | `human_active` | Cancel AI run; assign member |
| `ai_active` | `marked_spam` | — | `closed` | Block sender |
| `human_queued` | `staff_accepted` | Member has permission | `human_active` | Cancel AI run; assign member |
| `human_queued` | `customer_message` | — | `human_queued` | Append message |
| `human_queued` | `queue_sla_breached` | — | `human_queued` | Escalate to a manager |
| `human_queued` | `staff_resolved` | — | `resolved` | Close the open handoff; request rating |
| `human_queued` | `marked_spam` | — | `closed` | Close the open handoff; block sender |
| `waiting_customer` | `customer_message` | — | `ai_active` | Start AI run |
| `waiting_customer` | `idle_elapsed` | No reply in the channel's idle period | `resolved` | — |
| `waiting_customer` | `handoff_required` | The customer asked for a person | `human_queued` | Create handoff with transcript summary |
| `waiting_customer` | `goal_completed` | The customer booked with the button of a card | `resolved` | Send confirmation |
| `waiting_customer` | `staff_accepted` | Member has permission | `human_active` | Cancel AI run; assign member |
| `waiting_customer` | `marked_spam` | — | `closed` | Block sender |
| `resolved` | `customer_message` | Last handled by AI and AI available | `ai_active` | Start AI run |
| `resolved` | `customer_message` | Last handled by a person or AI unavailable | `human_queued` | Notify team |
| `resolved` | `handoff_required` | The customer asked for a person | `human_queued` | Create handoff with transcript summary |
| `resolved` | `reopen_window_elapsed` | 72 hours passed | `closed` | Finalise summary |
| `human_active` | `customer_message` | — | `human_active` | Agent-assist drafts a suggestion |
| `human_active` | `staff_replied` | By the assignee | `human_active` | Send reply |
| `human_active` | `staff_accepted` | Another member with permission | `human_active` | Assign this member; tell the former one |
| `human_active` | `returned_to_ai` | AI agent enabled | `waiting_customer` | Unassign member |
| `human_active` | `assignee_unavailable` | Member offline past the limit | `human_queued` | Notify team |
| `human_active` | `staff_resolved` | — | `resolved` | Request rating |
| `human_active` | `marked_spam` | — | `closed` | Block sender |

A message that arrives after `closed` starts a new conversation linked to the same customer.

## Lead

Column: `lead.status`. Sales pipeline. Tenants name their own stages; each stage maps to one of these statuses.

```mermaid
stateDiagram-v2
  [*] --> new
  new --> contacted: contact_made
  new --> qualified: qualified
  contacted --> qualified: qualified
  qualified --> quoted: quote_sent
  quoted --> quoted: quote_sent
  quoted --> qualified: quote_closed
  quoted --> won: quote_accepted / order_created
  new --> won: order_created
  contacted --> won: order_created
  qualified --> won: order_created
  new --> lost: lead_lost
  contacted --> lost: lead_lost
  qualified --> lost: lead_lost
  quoted --> lost: lead_lost
  new --> disqualified: disqualified
  contacted --> disqualified: disqualified
  qualified --> disqualified: disqualified
  new --> new: sla_breached
  lost --> contacted: reopened
  won --> [*]
  disqualified --> [*]
```

Initial state: `new`. Accepting states: `won`, `lost`, `disqualified`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `new` | `contact_made` | — | `contacted` | Stop the first-response SLA timer |
| `new` | `qualified` | Need and a contact method are known | `qualified` | Match or create customer; score lead |
| `new` | `order_created` | Customer is linked | `won` | Withdraw open quotes; record attribution |
| `new` | `lead_lost` | Reason given | `lost` | Withdraw open quotes |
| `new` | `disqualified` | Spam, duplicate or not served | `disqualified` | Link the original if duplicate |
| `new` | `sla_breached` | — | `new` | Notify owner; may trigger a workflow |
| `contacted` | `qualified` | Need and a contact method are known | `qualified` | Match or create customer; score lead |
| `contacted` | `order_created` | Customer is linked | `won` | Withdraw open quotes; record attribution |
| `contacted` | `lead_lost` | Reason given | `lost` | Withdraw open quotes |
| `contacted` | `disqualified` | Spam, duplicate or not served | `disqualified` | Link the original if duplicate |
| `qualified` | `quote_sent` | — | `quoted` | — |
| `qualified` | `order_created` | Customer is linked | `won` | Withdraw open quotes; record attribution |
| `qualified` | `lead_lost` | Reason given | `lost` | Withdraw open quotes |
| `qualified` | `disqualified` | Spam, duplicate or not served | `disqualified` | Link the original if duplicate |
| `quoted` | `quote_sent` | — | `quoted` | — |
| `quoted` | `quote_closed` | Last open quote declined, expired or withdrawn | `qualified` | Create follow-up task |
| `quoted` | `quote_accepted` | — | `won` | Withdraw the other open quotes; record attribution |
| `quoted` | `order_created` | Customer is linked | `won` | Withdraw open quotes; record attribution |
| `quoted` | `lead_lost` | Reason given | `lost` | Withdraw open quotes |
| `lost` | `reopened` | — | `contacted` | Create follow-up task |

An open quote is `draft`, `pending_approval` or `sent`. `quote_closed` is sent to the lead only if the lead is `quoted` and no other quote of it is `sent`. So a quote can always expire or be withdrawn, also when its lead is already won or lost.

## Quote

Column: `quote.status`. A priced offer. Revising a sent quote creates a new row, so the customer's copy never changes.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> sent: submitted
  draft --> pending_approval: submitted
  pending_approval --> sent: approved
  pending_approval --> draft: rejected
  sent --> sent: viewed
  sent --> accepted: accepted
  sent --> declined: declined
  sent --> expired: validity_elapsed
  sent --> superseded: revised
  draft --> withdrawn: withdrawn
  pending_approval --> withdrawn: withdrawn
  sent --> withdrawn: withdrawn
  accepted --> [*]
  declined --> [*]
  expired --> [*]
  superseded --> [*]
  withdrawn --> [*]
```

Initial state: `draft`. Accepting states: `accepted`, `declined`, `expired`, `superseded`, `withdrawn`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `draft` | `submitted` | Within the author's limits | `sent` | Freeze lines; send to customer |
| `draft` | `submitted` | Over a discount or total limit, or drafted by AI without auto-send | `pending_approval` | Create approval request |
| `draft` | `withdrawn` | — | `withdrawn` | Emit `quote_closed` to the lead if it was sent |
| `sent` | `viewed` | — | `sent` | Record first view |
| `sent` | `accepted` | Up to the end of `valid_until` | `accepted` | Create the order; emit `quote_accepted` to the lead; tell the author |
| `sent` | `declined` | — | `declined` | Store the reason; emit `quote_closed` to the lead; tell the author |
| `sent` | `validity_elapsed` | — | `expired` | Emit `quote_closed` to the lead; tell the author |
| `sent` | `revised` | — | `superseded` | Create the next revision as draft |
| `sent` | `withdrawn` | — | `withdrawn` | Emit `quote_closed` to the lead if it was sent |
| `pending_approval` | `approved` | Approver is not the author, and their limit covers the quote | `sent` | Freeze lines; send to customer |
| `pending_approval` | `rejected` | — | `draft` | Return comments to author |
| `pending_approval` | `withdrawn` | — | `withdrawn` | Emit `quote_closed` to the lead if it was sent |

## Order

Column: `sales_order.status`. Covers every way of fulfilling an order, while the details live in its appointments, deliveries and production orders. Orders entered by staff are confirmed immediately.

```mermaid
stateDiagram-v2
  [*] --> requested
  requested --> confirmed: confirmed
  requested --> cancelled: declined / request_expired / customer_cancelled
  confirmed --> cancelled: customer_cancelled / business_cancelled
  confirmed --> confirmed: customer_cancelled
  confirmed --> in_progress: work_started
  confirmed --> on_hold: hold_placed
  in_progress --> on_hold: hold_placed
  on_hold --> confirmed: hold_released
  on_hold --> in_progress: hold_released
  in_progress --> completed: work_completed
  completed --> in_progress: rework_opened
  completed --> closed: settled
  in_progress --> cancelled: business_cancelled
  on_hold --> cancelled: business_cancelled
  closed --> [*]
  cancelled --> [*]
```

Initial state: `requested`. Accepting states: `closed`, `cancelled`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `requested` | `confirmed` | Slot, stock or delivery date is held; required deposit paid | `confirmed` | Confirm appointments; reserve stock; create production orders; notify customer |
| `requested` | `declined` | Reason given | `cancelled` | Release holds; notify customer |
| `requested` | `request_expired` | Not confirmed in time; not from a quote; no open deposit invoice | `cancelled` | Release holds; notify customer and manager |
| `requested` | `customer_cancelled` | — | `cancelled` | Release holds |
| `confirmed` | `customer_cancelled` | In time, or the rule is free or fee, or entered by staff | `cancelled` | Cancel fulfilment; release stock; draft invoice for the fee; task to give back money |
| `confirmed` | `customer_cancelled` | Late, by the customer, and a person must decide | `confirmed` | Create task for a manager to decide |
| `confirmed` | `work_started` | First fulfilment started | `in_progress` | Notify customer |
| `confirmed` | `hold_placed` | Reason: parts, payment, customer or other | `on_hold` | Cancel open visits; create task |
| `confirmed` | `business_cancelled` | Reason given and permission | `cancelled` | Cancel fulfilment; release stock; invoice delivered work or refund |
| `in_progress` | `hold_placed` | Reason: parts, payment, customer or other; no visit is running | `on_hold` | Cancel open visits; create task |
| `in_progress` | `work_completed` | Every line fulfilled or removed | `completed` | Create a draft invoice for anything unbilled; request feedback; check for `settled` |
| `in_progress` | `business_cancelled` | Reason given and permission | `cancelled` | Cancel fulfilment; release stock; invoice delivered work or refund |
| `on_hold` | `hold_released` | No fulfilment started | `confirmed` | — |
| `on_hold` | `hold_released` | Some fulfilment started | `in_progress` | — |
| `on_hold` | `business_cancelled` | Reason given and permission | `cancelled` | Cancel fulfilment; release stock; invoice delivered work or refund |
| `completed` | `rework_opened` | Reason given | `in_progress` | The order needs a new visit |
| `completed` | `settled` | Nothing is left to bill; no invoice is draft, open or partially paid | `closed` | Update customer value and margin |

## Appointment

Column: `appointment.status`. A visit, on-premises service or reservation. The travel steps `en_route` and `arrived` are optional.

```mermaid
stateDiagram-v2
  [*] --> held
  held --> scheduled: confirmed
  held --> cancelled: hold_expired / cancelled
  scheduled --> scheduled: rescheduled / reassigned
  scheduled --> en_route: departed
  en_route --> scheduled: rescheduled
  en_route --> arrived: arrived
  arrived --> in_progress: started
  scheduled --> in_progress: started
  en_route --> in_progress: started
  scheduled --> no_show: customer_absent
  en_route --> no_show: customer_absent
  arrived --> no_show: customer_absent
  in_progress --> completed: finished
  in_progress --> incomplete: return_needed
  scheduled --> cancelled: cancelled
  en_route --> cancelled: cancelled
  arrived --> cancelled: cancelled
  completed --> [*]
  incomplete --> [*]
  no_show --> [*]
  cancelled --> [*]
```

Initial state: `held`. Accepting states: `completed`, `incomplete`, `no_show`, `cancelled`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `held` | `confirmed` | Hold still valid; employee and resources free | `scheduled` | Send confirmation; sync calendars; plan reminders |
| `held` | `hold_expired` | `hold_expires_at` passed | `cancelled` | Free the slot |
| `held` | `cancelled` | Reason given | `cancelled` | Free the slot; notify everyone affected |
| `scheduled` | `rescheduled` | New slot free | `scheduled` | Move slot; notify everyone affected |
| `scheduled` | `reassigned` | New employee free and qualified | `scheduled` | Notify both employees and the customer |
| `scheduled` | `departed` | Kind is on-site and an employee is assigned | `en_route` | Share position and ETA with the customer |
| `scheduled` | `started` | An employee or resource is assigned | `in_progress` | Start time entry; emit `work_started` to the order |
| `scheduled` | `customer_absent` | Reason given; the start time has passed | `no_show` | Apply no-show policy; create follow-up task |
| `scheduled` | `cancelled` | Reason given | `cancelled` | Free the slot; notify everyone affected |
| `en_route` | `rescheduled` | New slot free | `scheduled` | Stop sharing position; notify customer |
| `en_route` | `arrived` | — | `arrived` | Stop sharing position |
| `en_route` | `started` | — | `in_progress` | Stop sharing position; start time entry; emit `work_started` to the order |
| `en_route` | `customer_absent` | Reason given; the start time has passed | `no_show` | Stop sharing position; apply no-show policy; create follow-up task |
| `en_route` | `cancelled` | Reason given | `cancelled` | Free the slot; notify everyone affected |
| `arrived` | `started` | — | `in_progress` | Start time entry; emit `work_started` to the order |
| `arrived` | `customer_absent` | Reason given; the start time has passed | `no_show` | Apply no-show policy; create follow-up task |
| `arrived` | `cancelled` | Reason given | `cancelled` | Free the slot; notify everyone affected |
| `in_progress` | `finished` | Required checklist done | `completed` | Stop time entry; consume stock; update fulfilled quantity |
| `in_progress` | `return_needed` | Reason given | `incomplete` | Stop time entry; the order stays in progress until a linked follow-up visit is finished |

A `delivery` uses the same automaton: `departed` means handed to the courier, `started` means unloading, `finished` requires proof of delivery, and `return_needed` means goods were refused or only partly accepted.

## Invoice

Column: `invoice.status`. Being overdue is not a state, because both `open` and `partially_paid` invoices can be overdue.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> open: issued
  draft --> void: discarded
  open --> open: due_date_passed / balance_changed
  partially_paid --> partially_paid: due_date_passed / balance_changed
  open --> paid: balance_changed
  partially_paid --> paid: balance_changed
  open --> partially_paid: balance_changed
  paid --> partially_paid: balance_changed
  partially_paid --> open: balance_changed
  paid --> open: balance_changed
  paid --> paid: balance_changed
  open --> void: voided
  open --> uncollectible: written_off
  partially_paid --> uncollectible: written_off
  uncollectible --> paid: balance_changed
  uncollectible --> uncollectible: balance_changed
  void --> [*]
```

Initial state: `draft`. Accepting states: `paid`, `void`, `uncollectible`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `draft` | `issued` | Has lines; total is positive; its order is not cancelled | `open` | Assign number; a due date that has passed gives way to the default; freeze lines; send to customer |
| `draft` | `discarded` | — | `void` | — |
| `open` | `due_date_passed` | — | `open` | Start reminders |
| `open` | `balance_changed` | Balance is zero or below | `paid` | Stop reminders; re-check order for `settled` |
| `open` | `balance_changed` | Balance positive, net payments positive | `partially_paid` | — |
| `open` | `balance_changed` | Balance positive, net payments zero | `open` | — |
| `open` | `voided` | Net payments are zero | `void` | Notify customer; re-check order for `settled` |
| `open` | `written_off` | Finance permission; reason given | `uncollectible` | Record loss; re-check order for `settled` |
| `partially_paid` | `due_date_passed` | — | `partially_paid` | Start reminders |
| `partially_paid` | `balance_changed` | Balance is zero or below | `paid` | Stop reminders; re-check order for `settled` |
| `partially_paid` | `balance_changed` | Balance positive, net payments positive | `partially_paid` | — |
| `partially_paid` | `balance_changed` | Balance positive, net payments zero | `open` | — |
| `partially_paid` | `written_off` | Finance permission; reason given | `uncollectible` | Record loss; re-check order for `settled` |
| `paid` | `balance_changed` | Balance positive, net payments positive | `partially_paid` | — |
| `paid` | `balance_changed` | Balance positive, net payments zero | `open` | — |
| `paid` | `balance_changed` | Balance is zero or below | `paid` | — |
| `uncollectible` | `balance_changed` | Balance is zero or below | `paid` | Reverse the recorded loss |
| `uncollectible` | `balance_changed` | Balance positive | `uncollectible` | Adjust the recorded loss |

`balance_changed` is raised by any payment allocation, credit note, refund, returned payment or chargeback. A balance below zero, more money than the total, counts as paid, so the payment is kept; payments are checked against the balance first, so it should not happen (#137). A goodwill refund is paired with a credit note, so the invoice stays `paid`.

## Payment

Column: `payment.status`. Covers online payments and money a specialist collects on site. Provider webhooks are the source of truth for online payments.

```mermaid
stateDiagram-v2
  [*] --> pending
  pending --> authorized: authorized
  pending --> succeeded: captured / recorded_offline
  authorized --> succeeded: captured
  pending --> failed: declined
  pending --> cancelled: cancelled
  authorized --> cancelled: cancelled / authorization_expired
  succeeded --> failed: payment_returned
  succeeded --> partially_refunded: refund_settled
  partially_refunded --> partially_refunded: refund_settled
  succeeded --> refunded: refund_settled
  partially_refunded --> refunded: refund_settled
  succeeded --> disputed: dispute_opened
  partially_refunded --> disputed: dispute_opened
  disputed --> succeeded: dispute_won
  disputed --> partially_refunded: dispute_won
  disputed --> refunded: dispute_won
  disputed --> charged_back: dispute_lost
  disputed --> disputed: refund_settled
  charged_back --> charged_back: refund_settled
  refunded --> [*]
  charged_back --> [*]
  failed --> [*]
  cancelled --> [*]
```

Initial state: `pending`. Accepting states: `succeeded`, `partially_refunded`, `refunded`, `charged_back`, `failed`, `cancelled`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `pending` | `authorized` | Card or wallet | `authorized` | — |
| `pending` | `captured` | Provider confirmed | `succeeded` | Allocate to invoices; send receipt |
| `pending` | `recorded_offline` | Cash, check or bank transfer; employee has permission | `succeeded` | Record collector; allocate to invoices, or keep for the order; send receipt |
| `pending` | `declined` | Payment page closed after a declined card | `failed` | Offer to pay again |
| `pending` | `cancelled` | Payment page closed without a try, or replaced by a new one | `cancelled` | Close the page at the provider |
| `authorized` | `captured` | Provider confirmed | `succeeded` | Allocate to invoices; send receipt |
| `authorized` | `cancelled` | — | `cancelled` | Release authorization |
| `authorized` | `authorization_expired` | — | `cancelled` | Notify finance |
| `succeeded` | `payment_returned` | Reason given: bounced, returned, given back or entered by mistake | `failed` | Reverse allocations; notify finance |
| `succeeded` | `refund_settled` | Total refunded is below the amount | `partially_refunded` | Update invoice balance |
| `succeeded` | `refund_settled` | Total refunded equals the amount | `refunded` | Update invoice balance |
| `succeeded` | `dispute_opened` | — | `disputed` | Collect evidence; notify finance |
| `partially_refunded` | `refund_settled` | Total refunded is below the amount | `partially_refunded` | Update invoice balance |
| `partially_refunded` | `refund_settled` | Total refunded equals the amount | `refunded` | Update invoice balance |
| `partially_refunded` | `dispute_opened` | — | `disputed` | Collect evidence; notify finance |
| `disputed` | `dispute_won` | Nothing refunded | `succeeded` | — |
| `disputed` | `dispute_won` | Partly refunded | `partially_refunded` | — |
| `disputed` | `dispute_won` | Refunded in full while the dispute was open | `refunded` | — |
| `disputed` | `dispute_lost` | — | `charged_back` | Take what is left of the payment off its invoices; tell a person when the bank took more |
| `disputed` | `refund_settled` | A refund sent before the dispute opened is settled | `disputed` | Update invoice balance |
| `charged_back` | `refund_settled` | A refund that waited when the dispute was lost is settled | `charged_back` | Tell a person: the customer may have the money twice |

## Purchase order

Column: `purchase_order.status`. Replenishment, created by staff or automatically when stock falls to its reorder point.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> sent: submitted
  draft --> pending_approval: submitted
  pending_approval --> sent: approved
  pending_approval --> draft: rejected
  sent --> sent: supplier_confirmed / delivery_late
  partially_received --> partially_received: delivery_late / goods_received
  sent --> partially_received: goods_received
  sent --> received: goods_received
  partially_received --> received: goods_received
  partially_received --> closed_short: closed_short
  draft --> cancelled: cancelled
  pending_approval --> cancelled: cancelled
  sent --> cancelled: cancelled
  received --> [*]
  closed_short --> [*]
  cancelled --> [*]
```

Initial state: `draft`. Accepting states: `received`, `closed_short`, `cancelled`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `draft` | `submitted` | Within the buyer's limit, or inside auto-order rules | `sent` | Send to supplier |
| `draft` | `submitted` | Over the limit | `pending_approval` | Create approval request |
| `draft` | `cancelled` | Nothing received | `cancelled` | Notify supplier if sent |
| `sent` | `supplier_confirmed` | — | `sent` | Update expected date |
| `sent` | `delivery_late` | Expected date passed | `sent` | Raise risk alert; re-check dependent orders |
| `sent` | `goods_received` | Some lines still outstanding | `partially_received` | Post receipt and stock movements |
| `sent` | `goods_received` | All lines received | `received` | Post receipt and stock movements; release order holds |
| `sent` | `cancelled` | Nothing received | `cancelled` | Notify supplier if sent |
| `pending_approval` | `approved` | Approver is not the author | `sent` | Send to supplier |
| `pending_approval` | `rejected` | — | `draft` | Return comments |
| `pending_approval` | `cancelled` | Nothing received | `cancelled` | Notify supplier if sent |
| `partially_received` | `delivery_late` | Expected date passed | `partially_received` | Raise risk alert; re-check dependent orders |
| `partially_received` | `goods_received` | Some lines still outstanding | `partially_received` | Post receipt and stock movements |
| `partially_received` | `goods_received` | All lines received | `received` | Post receipt and stock movements; release order holds |
| `partially_received` | `closed_short` | Rest will not arrive | `closed_short` | Suggest another supplier |

## Production order

Column: `production_order.status`. Making goods in a workshop or kitchen.

```mermaid
stateDiagram-v2
  [*] --> planned
  planned --> planned: rescheduled
  planned --> released: released
  released --> in_progress: started
  in_progress --> paused: paused
  paused --> in_progress: resumed
  in_progress --> quality_check: steps_finished
  quality_check --> completed: check_passed
  quality_check --> in_progress: check_failed
  quality_check --> planned: check_failed
  planned --> cancelled: cancelled
  released --> cancelled: cancelled
  in_progress --> cancelled: cancelled
  paused --> cancelled: cancelled
  completed --> [*]
  cancelled --> [*]
```

Initial state: `planned`. Accepting states: `completed`, `cancelled`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `planned` | `rescheduled` | Capacity available | `planned` | Recalculate promised dates |
| `planned` | `released` | Materials reserved and capacity assigned | `released` | Publish steps to the workshop |
| `planned` | `cancelled` | Reason given | `cancelled` | Release reservations; post material already used |
| `released` | `started` | — | `in_progress` | Emit `work_started` to the order |
| `released` | `cancelled` | Reason given | `cancelled` | Release reservations; post material already used |
| `in_progress` | `paused` | Reason given | `paused` | Record downtime; re-check due date |
| `in_progress` | `steps_finished` | All steps done | `quality_check` | — |
| `in_progress` | `cancelled` | Reason given | `cancelled` | Release reservations; post material already used |
| `paused` | `resumed` | — | `in_progress` | Close downtime |
| `paused` | `cancelled` | Reason given | `cancelled` | Release reservations; post material already used |
| `quality_check` | `check_passed` | — | `completed` | Post material use and output; update fulfilled quantity; calculate unit cost |
| `quality_check` | `check_failed` | Can be repaired | `in_progress` | Add rework step |
| `quality_check` | `check_failed` | Must be scrapped | `planned` | Post scrap; plan the replacement quantity |

## Workflow run

Column: `workflow_run.status`. One execution of a no-code automation: trigger, conditions and actions, including AI steps. A run keeps the workflow version it started with.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: picked_up
  running --> running: step_succeeded
  running --> succeeded: step_succeeded
  running --> waiting: step_failed / wait_started
  running --> failed: step_failed
  waiting --> running: resumed
  running --> awaiting_approval: approval_requested
  awaiting_approval --> running: approved
  awaiting_approval --> cancelled: rejected / approval_expired / cancelled
  queued --> cancelled: cancelled
  running --> cancelled: cancelled
  waiting --> cancelled: cancelled
  failed --> queued: retried
  succeeded --> [*]
  cancelled --> [*]
```

Initial state: `queued`. Accepting states: `succeeded`, `failed`, `cancelled`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `queued` | `picked_up` | Tenant is active and within quota | `running` | Execute first step |
| `queued` | `cancelled` | By staff, or the tenant lost access | `cancelled` | Stop before the next step |
| `running` | `step_succeeded` | Another step follows | `running` | Save output; execute next step |
| `running` | `step_succeeded` | No step follows | `succeeded` | — |
| `running` | `step_failed` | Retryable and attempts remain | `waiting` | Set `resume_at` with back-off |
| `running` | `step_failed` | Not retryable or attempts used up | `failed` | Notify workflow owner |
| `running` | `wait_started` | Delay or external event | `waiting` | Set `resume_at` or subscribe to the event |
| `running` | `approval_requested` | Action is marked risky | `awaiting_approval` | Notify approvers |
| `running` | `cancelled` | By staff, or the tenant lost access | `cancelled` | Stop before the next step |
| `waiting` | `resumed` | — | `running` | Continue from saved step |
| `waiting` | `cancelled` | By staff, or the tenant lost access | `cancelled` | Stop before the next step |
| `failed` | `retried` | By staff | `queued` | Keep completed steps |
| `awaiting_approval` | `approved` | Approver has permission and did not publish the workflow | `running` | Execute the approved action |
| `awaiting_approval` | `rejected` | — | `cancelled` | Record reason |
| `awaiting_approval` | `approval_expired` | — | `cancelled` | Notify workflow owner |
| `awaiting_approval` | `cancelled` | By staff, or the tenant lost access | `cancelled` | Stop before the next step |

Completed actions are not undone on failure or cancellation. A workflow that needs compensation must include it as explicit steps.

## Anomaly

Column: `anomaly.status`. Closes the loop from detection to action to checking the result.

```mermaid
stateDiagram-v2
  [*] --> detected
  detected --> acknowledged: acknowledged
  detected --> acting: action_started
  acknowledged --> acting: action_started
  acting --> acknowledged: action_failed / review_due
  acting --> resolved: review_due / metric_recovered
  detected --> resolved: metric_recovered
  acknowledged --> resolved: metric_recovered
  detected --> dismissed: dismissed
  acknowledged --> dismissed: dismissed
  resolved --> [*]
  dismissed --> [*]
```

Initial state: `detected`. Accepting states: `resolved`, `dismissed`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `detected` | `acknowledged` | — | `acknowledged` | Assign owner |
| `detected` | `action_started` | Tenant allowed automatic action for this risk | `acting` | Start workflow run |
| `detected` | `metric_recovered` | In range for the full observation period | `resolved` | — |
| `detected` | `dismissed` | Reason given | `dismissed` | Use as feedback for detection |
| `acknowledged` | `action_started` | — | `acting` | Start workflow run or create task |
| `acknowledged` | `metric_recovered` | In range for the full observation period | `resolved` | — |
| `acknowledged` | `dismissed` | Reason given | `dismissed` | Use as feedback for detection |
| `acting` | `action_failed` | — | `acknowledged` | Notify owner |
| `acting` | `review_due` | Metric still outside its range | `acknowledged` | Suggest the next action |
| `acting` | `review_due` | Metric back in range | `resolved` | Record the effect of the action |
| `acting` | `metric_recovered` | In range for the full observation period | `resolved` | — |

## Knowledge document version

Column: `knowledge_document_version.status`. Turns an upload into something AI may quote. Only `published` versions are searchable.

```mermaid
stateDiagram-v2
  [*] --> uploaded
  uploaded --> processing: scan_passed
  uploaded --> failed: scan_failed
  processing --> published: indexed
  processing --> in_review: indexed
  processing --> failed: indexing_failed
  in_review --> published: approved
  in_review --> archived: rejected
  published --> archived: replaced / withdrawn
  failed --> processing: retried
  archived --> [*]
```

Initial state: `uploaded`. Accepting states: `archived`, `failed`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `uploaded` | `scan_passed` | Type and size allowed | `processing` | Extract text; split; embed |
| `uploaded` | `scan_failed` | — | `failed` | Delete file; notify uploader |
| `processing` | `indexed` | Auto-publish is on | `published` | Replace the previous version; make searchable |
| `processing` | `indexed` | Auto-publish is off | `in_review` | Ask for review |
| `processing` | `indexing_failed` | — | `failed` | Notify uploader |
| `failed` | `retried` | File still stored | `processing` | — |
| `published` | `replaced` | A newer version was published | `archived` | Delete chunks |
| `published` | `withdrawn` | — | `archived` | Delete chunks |
| `in_review` | `approved` | Approver is not the uploader | `published` | Replace the previous version; make searchable |
| `in_review` | `rejected` | — | `archived` | Delete chunks |

## Integration connection

Column: `integration_connection.status`. A real link to an external system, such as QuickBooks or Stripe.

```mermaid
stateDiagram-v2
  [*] --> authorizing
  authorizing --> connected: authorized
  authorizing --> disconnected: authorization_failed
  connected --> connected: sync_succeeded
  connected --> degraded: sync_failed
  degraded --> degraded: sync_failed
  degraded --> connected: sync_succeeded
  connected --> needs_reauth: credentials_rejected
  degraded --> needs_reauth: credentials_rejected
  needs_reauth --> connected: authorized
  connected --> disconnected: disconnected
  degraded --> disconnected: disconnected
  needs_reauth --> disconnected: disconnected
  disconnected --> [*]
```

Initial state: `authorizing`. Accepting states: `disconnected`.

| From | Event | Guard | To | Effects |
|---|---|---|---|---|
| `authorizing` | `authorized` | Scopes granted; plan allows another integration | `connected` | Store credentials; start first sync |
| `authorizing` | `authorization_failed` | Denied or timed out | `disconnected` | — |
| `connected` | `sync_succeeded` | — | `connected` | Update `last_sync_at` |
| `connected` | `sync_failed` | Temporary error | `degraded` | Retry with back-off |
| `connected` | `credentials_rejected` | Access lost, or Stripe stopped payments of the account | `needs_reauth` | Pause sync; ask an admin to reconnect |
| `connected` | `disconnected` | By staff, or the tenant is closing | `disconnected` | Revoke and delete credentials; keep external references |
| `degraded` | `sync_failed` | Temporary error | `degraded` | Alert after repeated failures |
| `degraded` | `sync_succeeded` | — | `connected` | Catch up missed changes |
| `degraded` | `credentials_rejected` | — | `needs_reauth` | Pause sync; ask an admin to reconnect |
| `degraded` | `disconnected` | By staff, or the tenant is closing | `disconnected` | Revoke and delete credentials; keep external references |
| `needs_reauth` | `authorized` | Same external account | `connected` | Catch up missed changes |
| `needs_reauth` | `disconnected` | By staff, or the tenant is closing | `disconnected` | Revoke and delete credentials; keep external references |
