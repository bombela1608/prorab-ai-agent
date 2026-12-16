import re, sys
from collections import defaultdict
OUT = "../state-machines.md"
DM = "src/data-model.md"

# (title, column, intro, initial, accepting, rows, outro); row = "from[,from] | event | guard | to | effects"
M = []
def m(*a): M.append(a)

m("Tenant", "tenant.status", "The life of a company on the platform. Only `active` allows changes to business data; `read_only` still allows viewing, export and paying.",
"provisioning", ["deleted"], """
provisioning | provisioned | | active | Owner, roles and first location exist; from 4.5 the trial starts
provisioning | setup_abandoned | Not finished in 24 hours | purging | Remove partial data
active | access_lost | Subscription became expired or cancelled | read_only | Stop AI agents, workflows and bookings; notify owner
read_only | access_regained | A subscription grants access | active | Resume agents and workflows
active,read_only | platform_suspended | Abuse, fraud or security incident | suspended | Set platform hold; block sign-in and API
suspended | reinstated | Subscription grants access | active | Clear platform hold
suspended | reinstated | Subscription does not grant access | read_only | Clear platform hold
active,read_only | closure_requested | Owner, re-authenticated | closing | Offer full export; start the 30-day window
read_only | retention_elapsed | 90 days in `read_only`, owner warned | closing | Start the 30-day window
suspended | closure_requested | Platform operator | closing | Keep platform hold; start the 30-day window
closing | closure_cancelled | No platform hold, subscription grants access | active |
closing | closure_cancelled | No platform hold, no access granted | read_only |
closing | closure_cancelled | Platform hold set | suspended |
closing | window_elapsed | No legal hold | purging | Delete from every store listed in multi-tenancy
purging | purge_completed | Every store confirmed | deleted | Keep only a tombstone and required billing records
""", "")

m("Subscription", "subscription.status", "Commercial state, separate from tenant status. `trialing`, `active`, `past_due` and `cancelling` grant access. A company that returns after `expired` or `cancelled` gets a new subscription row.",
"trialing", ["expired","cancelled"], """
trialing | plan_purchased | Payment method accepted or contract signed | active | Apply plan entitlements
trialing | trial_ended | No plan purchased | expired | Emit `access_lost` to the tenant
trialing | cancel_requested | | cancelled | Emit `access_lost` to the tenant
active | renewal_paid | | active | Advance the period; reset usage counters
active | plan_changed | Current usage fits the new limits | active | Prorate; replace entitlements
active | renewal_failed | | past_due | Retry payment; notify owner
past_due | payment_recovered | | active | Advance the period
past_due | grace_elapsed | 14 days unpaid | expired | Emit `access_lost` to the tenant
past_due | cancel_requested | | cancelled | Emit `access_lost` to the tenant
active | cancel_requested | | cancelling | Access continues to the end of the period
cancelling | cancel_reverted | | active |
cancelling | period_ended | | cancelled | Emit `access_lost` to the tenant
""", "")

m("Membership", "membership.status", "How staff join and leave a company.",
"invited", ["removed"], """
invited | owner_created | Sent by provisioning for the person who signed up, email verified | active | Assign the owner role; set `is_owner`
invited | invitation_accepted | Token valid, email verified, seat available | active | Link to employee
invited | invitation_revoked | | removed | Invalidate token
invited | invitation_expired | 7 days passed | removed |
active | access_suspended | Not the last owner | suspended | End sessions for this tenant
suspended | access_restored | Seat available | active |
active | member_removed | Not the last owner | removed | End sessions; reassign open tasks and leads
suspended | member_removed | | removed | Reassign open tasks and leads
removed | reinvited | | invited | Send new token
""", "")

m("Conversation", "conversation.status", "Intake across chat, phone, SMS, email and messengers. AI answers first where it is allowed to, and a person can always take over.",
"received", ["closed"], """
received | routed | AI agent enabled and within its hours | ai_active | Start AI run
received | routed | AI disabled or outside its hours | human_queued | Notify team; send expected reply time
ai_active | ai_replied | Confidence at or above threshold, answer grounded | waiting_customer | Send reply; save citations
ai_active | handoff_required | Low confidence, complaint, request for a person, or tool failure | human_queued | Create handoff with transcript summary
ai_active | goal_completed | Request fulfilled, such as a booking | resolved | Send confirmation
ai_active | customer_message | | ai_active | Add to context; restart AI run
waiting_customer | customer_message | | ai_active | Start AI run
waiting_customer | idle_elapsed | No reply in the channel's idle period | resolved |
ai_active,waiting_customer,human_queued | staff_accepted | Member has permission | human_active | Cancel AI run; assign member
human_queued | customer_message | | human_queued | Append message
human_queued | queue_sla_breached | | human_queued | Escalate to a manager
human_active | customer_message | | human_active | Agent-assist drafts a suggestion
human_active | staff_replied | | human_active | Send reply
human_active | returned_to_ai | AI agent enabled | waiting_customer | Unassign member
human_active | assignee_unavailable | Member offline past the limit | human_queued | Notify team
human_queued,human_active | staff_resolved | | resolved | Request rating
resolved | customer_message | Last handled by AI and AI available | ai_active | Start AI run
resolved | customer_message | Last handled by a person or AI unavailable | human_queued | Notify team
resolved | reopen_window_elapsed | 72 hours passed | closed | Finalise summary
received,ai_active,waiting_customer,human_queued,human_active | marked_spam | | closed | Block sender
""", "A message that arrives after `closed` starts a new conversation linked to the same customer.")

m("Lead", "lead.status", "Sales pipeline. Tenants name their own stages; each stage maps to one of these statuses.",
"new", ["won","lost","disqualified"], """
new | contact_made | | contacted | Stop the first-response SLA timer
new,contacted | qualified | Need and a contact method are known | qualified | Match or create customer; score lead
qualified | quote_sent | | quoted |
quoted | quote_sent | | quoted |
quoted | quote_closed | Last open quote declined, expired or withdrawn | qualified | Create follow-up task
quoted | quote_accepted | | won | Create order from quote
new,contacted,qualified,quoted | order_created | Customer is linked | won | Withdraw open quotes; record attribution
new,contacted,qualified,quoted | lead_lost | Reason given | lost | Withdraw open quotes
new,contacted,qualified | disqualified | Spam, duplicate or not served | disqualified | Link the original if duplicate
new | sla_breached | | new | Notify owner; may trigger a workflow
lost | reopened | | contacted | Create follow-up task
""", "")

m("Quote", "quote.status", "A priced offer. Revising a sent quote creates a new row, so the customer's copy never changes.",
"draft", ["accepted","declined","expired","superseded","withdrawn"], """
draft | submitted | Within the author's limits | sent | Freeze lines; send to customer
draft | submitted | Over a discount or total limit, or drafted by AI without auto-send | pending_approval | Create approval request
pending_approval | approved | Approver is not the author | sent | Freeze lines; send to customer
pending_approval | rejected | | draft | Return comments to author
sent | viewed | | sent | Record first view
sent | accepted | Before `valid_until` | accepted | Emit `quote_accepted` to the lead, or create the order
sent | declined | | declined | Emit `quote_closed` to the lead
sent | validity_elapsed | | expired | Emit `quote_closed` to the lead
sent | revised | | superseded | Create the next revision as draft
draft,pending_approval,sent | withdrawn | | withdrawn | Emit `quote_closed` to the lead if it was sent
""", "")

m("Order", "sales_order.status", "Covers every way of fulfilling an order, while the details live in its appointments, deliveries and production orders. Orders entered by staff are confirmed immediately.",
"requested", ["closed","cancelled"], """
requested | confirmed | Slot, stock or delivery date is held; required deposit paid | confirmed | Confirm appointments; reserve stock; create production orders; notify customer
requested | declined | Reason given | cancelled | Release holds; notify customer
requested | request_expired | Not confirmed in time | cancelled | Release holds; notify customer and manager
requested | customer_cancelled | | cancelled | Release holds
confirmed | customer_cancelled | Within the cancellation policy | cancelled | Cancel fulfilment; release stock; refund deposit
confirmed | customer_cancelled | Outside the cancellation policy | confirmed | Create task for a manager to decide
confirmed | work_started | First fulfilment started | in_progress | Notify customer
confirmed,in_progress | hold_placed | Reason: parts, payment, customer or other | on_hold | Pause SLA; create task
on_hold | hold_released | No fulfilment started | confirmed |
on_hold | hold_released | Some fulfilment started | in_progress |
in_progress | work_completed | Every line fulfilled or removed | completed | Invoice anything unbilled; request feedback; check for `settled`
completed | rework_opened | Warranty or missed work | in_progress | Create follow-up appointment
completed | settled | No invoice is draft, open or partially paid | closed | Update customer value and margin
confirmed,in_progress,on_hold | business_cancelled | Reason given and permission | cancelled | Cancel fulfilment; release stock; invoice delivered work or refund
""", "")

m("Appointment", "appointment.status", "A visit, on-premises service or reservation. On-premises and remote work skips `en_route` and `arrived`.",
"held", ["completed","incomplete","no_show","cancelled"], """
held | confirmed | Hold still valid; employee and resources free | scheduled | Send confirmation; sync calendars; plan reminders
held | hold_expired | `hold_expires_at` passed | cancelled | Free the slot
scheduled | rescheduled | New slot free | scheduled | Move slot; notify everyone affected
scheduled | reassigned | New employee free and qualified | scheduled | Notify both employees and the customer
scheduled | departed | Kind is on-site and an employee is assigned | en_route | Share position and ETA with the customer
en_route | rescheduled | New slot free | scheduled | Stop sharing position; notify customer
en_route | arrived | | arrived | Stop sharing position
en_route | started | | in_progress | Stop sharing position; start time entry; emit `work_started` to the order
arrived | started | | in_progress | Start time entry; emit `work_started` to the order
scheduled | started | Kind is not on-site and an employee or resource is assigned | in_progress | Start time entry; emit `work_started` to the order
en_route | customer_absent | Reason given; the start time has passed | no_show | Stop sharing position; apply no-show policy; create follow-up task
scheduled,arrived | customer_absent | Reason given; the start time has passed | no_show | Apply no-show policy; create follow-up task
in_progress | finished | Required checklist done | completed | Stop time entry; consume stock; update fulfilled quantity
in_progress | return_needed | Reason given | incomplete | Stop time entry; create linked follow-up appointment
held,scheduled,en_route,arrived | cancelled | Reason given | cancelled | Free the slot; notify everyone affected
""", "A `delivery` uses the same automaton: `departed` means handed to the courier, `started` means unloading, `finished` requires proof of delivery, and `return_needed` means goods were refused or only partly accepted.")

m("Invoice", "invoice.status", "Being overdue is not a state, because both `open` and `partially_paid` invoices can be overdue.",
"draft", ["paid","void","uncollectible"], """
draft | issued | Has lines; total is positive | open | Assign number; freeze lines; send to customer
draft | discarded | | void |
open,partially_paid | due_date_passed | | = | Start reminders
open,partially_paid | balance_changed | Balance is zero | paid | Stop reminders; re-check order for `settled`
open,partially_paid,paid | balance_changed | Balance positive, net payments positive | partially_paid |
open,partially_paid,paid | balance_changed | Balance positive, net payments zero | open |
paid | balance_changed | Balance is zero | paid |
open | voided | Net payments are zero | void | Notify customer; re-check order for `settled`
open,partially_paid | written_off | Finance permission; reason given | uncollectible | Record loss; re-check order for `settled`
uncollectible | balance_changed | Balance is zero | paid | Reverse the recorded loss
uncollectible | balance_changed | Balance positive | uncollectible | Adjust the recorded loss
""", "`balance_changed` is raised by any payment allocation, credit note, refund, returned payment or chargeback. A goodwill refund is paired with a credit note, so the invoice stays `paid`.")

m("Payment", "payment.status", "Covers online payments and money a specialist collects on site. Provider webhooks are the source of truth for online payments.",
"pending", ["succeeded","partially_refunded","refunded","charged_back","failed","cancelled"], """
pending | authorized | Card or wallet | authorized |
pending,authorized | captured | Provider confirmed | succeeded | Allocate to invoices; send receipt
pending | recorded_offline | Cash, check or bank transfer; employee has permission | succeeded | Record collector; allocate to invoices; send receipt
pending | declined | | failed | Notify payer; offer another method
pending,authorized | cancelled | | cancelled | Release authorization
authorized | authorization_expired | | cancelled | Notify finance
succeeded | payment_returned | Reason given: bounced, returned, given back or entered by mistake | failed | Reverse allocations; notify finance
succeeded,partially_refunded | refund_settled | Total refunded is below the amount | partially_refunded | Update invoice balance
succeeded,partially_refunded | refund_settled | Total refunded equals the amount | refunded | Update invoice balance
succeeded,partially_refunded | dispute_opened | | disputed | Collect evidence; notify finance
disputed | dispute_won | Nothing refunded | succeeded |
disputed | dispute_won | Partly refunded | partially_refunded |
disputed | dispute_lost | | charged_back | Update invoice balance; notify owner
""", "")

m("Purchase order", "purchase_order.status", "Replenishment, created by staff or automatically when stock falls to its reorder point.",
"draft", ["received","closed_short","cancelled"], """
draft | submitted | Within the buyer's limit, or inside auto-order rules | sent | Send to supplier
draft | submitted | Over the limit | pending_approval | Create approval request
pending_approval | approved | | sent | Send to supplier
pending_approval | rejected | | draft | Return comments
sent | supplier_confirmed | | sent | Update expected date
sent,partially_received | delivery_late | Expected date passed | = | Raise risk alert; re-check dependent orders
sent,partially_received | goods_received | Some lines still outstanding | partially_received | Post receipt and stock movements
sent,partially_received | goods_received | All lines received | received | Post receipt and stock movements; release order holds
partially_received | closed_short | Rest will not arrive | closed_short | Suggest another supplier
draft,pending_approval,sent | cancelled | Nothing received | cancelled | Notify supplier if sent
""", "")

m("Production order", "production_order.status", "Making goods in a workshop or kitchen.",
"planned", ["completed","cancelled"], """
planned | rescheduled | Capacity available | planned | Recalculate promised dates
planned | released | Materials reserved and capacity assigned | released | Publish steps to the workshop
released | started | | in_progress | Emit `work_started` to the order
in_progress | paused | Reason given | paused | Record downtime; re-check due date
paused | resumed | | in_progress | Close downtime
in_progress | steps_finished | All steps done | quality_check |
quality_check | check_passed | | completed | Post material use and output; update fulfilled quantity; calculate unit cost
quality_check | check_failed | Can be repaired | in_progress | Add rework step
quality_check | check_failed | Must be scrapped | planned | Post scrap; plan the replacement quantity
planned,released,in_progress,paused | cancelled | Reason given | cancelled | Release reservations; post material already used
""", "")

m("Workflow run", "workflow_run.status", "One execution of a no-code automation: trigger, conditions and actions, including AI steps. A run keeps the workflow version it started with.",
"queued", ["succeeded","failed","cancelled"], """
queued | picked_up | Tenant is active and within quota | running | Execute first step
running | step_succeeded | Another step follows | running | Save output; execute next step
running | step_succeeded | No step follows | succeeded |
running | step_failed | Retryable and attempts remain | waiting | Set `resume_at` with back-off
running | step_failed | Not retryable or attempts used up | failed | Notify workflow owner
running | wait_started | Delay or external event | waiting | Set `resume_at` or subscribe to the event
waiting | resumed | | running | Continue from saved step
running | approval_requested | Action is marked risky | awaiting_approval | Notify approvers
awaiting_approval | approved | Approver has permission | running | Execute the approved action
awaiting_approval | rejected | | cancelled | Record reason
awaiting_approval | approval_expired | | cancelled | Notify workflow owner
queued,running,waiting,awaiting_approval | cancelled | By staff, or the tenant lost access | cancelled | Stop before the next step
failed | retried | By staff | queued | Keep completed steps
""", "Completed actions are not undone on failure or cancellation. A workflow that needs compensation must include it as explicit steps.")

m("Anomaly", "anomaly.status", "Closes the loop from detection to action to checking the result.",
"detected", ["resolved","dismissed"], """
detected | acknowledged | | acknowledged | Assign owner
detected | action_started | Tenant allowed automatic action for this risk | acting | Start workflow run
acknowledged | action_started | | acting | Start workflow run or create task
acting | action_failed | | acknowledged | Notify owner
acting | review_due | Metric still outside its range | acknowledged | Suggest the next action
acting | review_due | Metric back in range | resolved | Record the effect of the action
detected,acknowledged,acting | metric_recovered | In range for the full observation period | resolved |
detected,acknowledged | dismissed | Reason given | dismissed | Use as feedback for detection
""", "")

m("Knowledge document version", "knowledge_document_version.status", "Turns an upload into something AI may quote. Only `published` versions are searchable.",
"uploaded", ["archived","failed"], """
uploaded | scan_passed | Type and size allowed | processing | Extract text; split; embed
uploaded | scan_failed | | failed | Delete file; notify uploader
processing | indexed | Auto-publish is on | published | Replace the previous version; make searchable
processing | indexed | Auto-publish is off | in_review | Ask for review
processing | indexing_failed | | failed | Notify uploader
in_review | approved | | published | Replace the previous version; make searchable
in_review | rejected | | archived | Delete chunks
published | replaced | A newer version was published | archived | Delete chunks
published | withdrawn | | archived | Delete chunks
failed | retried | File still stored | processing |
""", "")

m("Integration connection", "integration_connection.status", "A real link to an external system, such as QuickBooks or Stripe.",
"authorizing", ["disconnected"], """
authorizing | authorized | Scopes granted; plan allows another integration | connected | Store credentials; start first sync
authorizing | authorization_failed | Denied or timed out | disconnected |
connected | sync_succeeded | | connected | Update `last_sync_at`
connected | sync_failed | Temporary error | degraded | Retry with back-off
degraded | sync_failed | Temporary error | degraded | Alert after repeated failures
degraded | sync_succeeded | | connected | Catch up missed changes
connected,degraded | credentials_rejected | | needs_reauth | Pause sync; ask an admin to reconnect
needs_reauth | authorized | Same external account | connected | Catch up missed changes
connected,degraded,needs_reauth | disconnected | By staff, or the tenant is closing | disconnected | Revoke and delete credentials; keep external references
""", "")

errs=[]; parts=[]; counts=[]
alltext=open(DM).read()
fsmcols=set()
for line in alltext.splitlines():
    if "`status` **FSM**" in line and line.startswith("| `"):
        fsmcols.add(re.match(r"\| `(\w+)`",line).group(1)+".status")
for title,col,intro,init,acc,raw,outro in M:
    rows=[]
    for l in raw.strip("\n").splitlines():
        f=[x.strip() for x in l.split("|")]
        assert len(f)==5,(title,l)
        for s in f[0].split(","): rows.append((s,f[1],f[2],s if f[3]=="=" else f[3],f[4]))
    states=[]
    for s in [init]+[x for r in rows for x in (r[0],r[3])]:
        if s not in states: states.append(s)
    srcs={r[0] for r in rows}
    groups=defaultdict(list)
    for r in rows: groups[r[0],r[1]].append(r)
    for k,g in groups.items():
        gs=[r[2] for r in g]
        if len(g)>1 and (not all(gs) or len(set(gs))!=len(gs)): errs.append((title,"ambiguous",k))
    def reach(start,edges):
        seen=set(start);st=list(start)
        while st:
            x=st.pop()
            for a,b in edges:
                if a==x and b not in seen: seen.add(b);st.append(b)
        return seen
    E=[(r[0],r[3]) for r in rows]
    if set(states)-reach([init],E): errs.append((title,"unreachable",set(states)-reach([init],E)))
    co=reach(acc,[(b,a) for a,b in E])
    if set(states)-co: errs.append((title,"cannot finish",set(states)-co))
    if set(acc)-set(states): errs.append((title,"bad accepting"))
    for s in states:
        if s not in srcs and s not in acc: errs.append((title,"dead end",s))
    if col not in fsmcols: errs.append((title,"not in data model",col))
    fsmcols.discard(col)
    ed={}
    for r in rows:
        l=ed.setdefault((r[0],r[3]),[])
        if r[1] not in l: l.append(r[1])
    d=["```mermaid","stateDiagram-v2",f"  [*] --> {init}"]+[f"  {a} --> {b}: {' / '.join(ev)}" for (a,b),ev in ed.items()]
    d+=[f"  {s} --> [*]" for s in acc if s not in srcs]+["```"]
    t=["| From | Event | Guard | To | Effects |","|---|---|---|---|---|"]
    for r in sorted(rows,key=lambda r:states.index(r[0])):
        t.append(f"| `{r[0]}` | `{r[1]}` | {r[2] or '—'} | `{r[3]}` | {r[4] or '—'} |")
    p=[f"## {title}",f"Column: `{col}`. {intro}","\n".join(d),f"Initial state: `{init}`. Accepting states: {', '.join('`'+a+'`' for a in acc)}.","\n".join(t)]
    if outro: p.append(outro)
    parts.append("\n\n".join(p)); counts.append((title,len(states),len(rows)))
fsmcols.discard("delivery.status")
if fsmcols: errs.append(("no automaton for",fsmcols))

index="\n".join(f"| [{t}](#{t.lower().replace(' ','-')}) | `{c}` | {s} | {n} |" for (t,s,n),(_,c,*_x) in zip(counts,M))
head=f"""# Workflows as finite automata

Related: [data model](data-model.md), [multi-tenancy](multi-tenancy.md).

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
2. Effects inside the same database that protect an invariant, such as holding a slot or posting stock, run in that transaction. Effects that leave the system, such as messages, payments or syncs, run afterwards from the outbox and may be retried.
3. Every event has an `event_id`. A repeated event is recognised from `state_transition` and returns the earlier result, so duplicate webhooks and double clicks are harmless.
4. Timers are events too. A timer is checked against the current state when it fires, so a late one is rejected rather than applied.
5. Machines communicate only through events. No machine writes another machine's status.
6. AI issues the same events as people, under its own permissions. Where a guard requires approval, AI cannot approve its own request.
7. Every transition needs the tenant to be `active`. The exceptions are the tenant, subscription and membership machines, incoming provider facts such as a settled refund, and cancellations caused by losing access.

Durations such as "72 hours" are proposed defaults, stored as settings rather than in code.

## Index

| Workflow | Column | States | Transitions |
|---|---|---|---|
{index}

## How the machines work together

A typical booking made through AI chat, from first message to closed order:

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
"""
if errs:
    print("ERRORS",*errs,sep="\n"); sys.exit(1)
open(OUT,"w").write(head+"\n"+"\n\n".join(parts)+"\n")
print("ok",len(M),sum(c[1] for c in counts),sum(c[2] for c in counts))

import json
o={}
for title,col,intro,init,acc,raw,outro in M:
    st=[];ev=[]
    for l in raw.strip("\n").splitlines():
        f=[x.strip() for x in l.split("|")]
        for s in f[0].split(",")+([f[3]] if f[3]!="=" else []):
            if s not in st: st.append(s)
        if f[1] not in ev: ev.append(f[1])
    o[col.split(".")[0]]=dict(title=title,states=st,events=ev)
o["delivery"]=o["appointment"]
json.dump(o,open(".build/fsm.json","w"))
