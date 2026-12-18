# Multi-tenancy

## Definition

A **tenant** is one company with an account on the platform. It is the boundary for data, billing, settings and deletion.

| | |
|---|---|
| Location | A branch inside a company. Not a boundary for data |
| Member | A staff login with a role in a company. One login can belong to several companies |
| Customer | Exists only inside one company |
| Operator | Our own staff. Never a member of a company |

A company with branches is one tenant. A franchise whose outlets are separate legal entities is several tenants.

## Rules

1. No company can read, change or notice data of another, through any interface, including AI.
2. A forgotten filter in the code returns nothing, never foreign data.
3. A busy company does not block the others.

## Isolation

All companies share one database and one schema. Every company table has `tenant_id`, and PostgreSQL row-level security (RLS) enforces it. Tables and policies are in the [data model](data-model.md) and its [SQL](data-model/schema.sql).

The code reaches company data only inside `withTenant`:

```sql
begin;
set local role app_runtime;
set local app.tenant_id = '<company id>';  -- ends with the transaction
-- queries
commit;
```

- Without a company, reads return nothing and writes fail.
- The id is checked to be a UUID before it is put into the statement, because `set local` takes no parameters.
- References between company tables include `tenant_id`, because PostgreSQL does not apply RLS when it checks foreign keys.
- Unique values are unique per company. Exceptions: addresses on the platform, hostnames, widget keys, phone numbers and key hashes.

| Database role | May |
|---|---|
| `app_runtime` | Work inside one company. Cannot bypass RLS |
| `app_system` | Find the company of a request, sign people in, create companies, read waiting events and timers |
| `app_operator` | From v1.0: read the tables of the operator console. No company data |
| `app_support` | From v1.0: read one company while its approved support access has not ended |
| `app_purge` | Delete rows of one company while it is in `purging` (v1.0), or of an old copy of the demo company (pilot) |
| `app_demo` | From the pilot: read the demo company for a demo session. No right to change |
| Owner of the schema | Change the structure, only during a release |

The application connects with one database user. This user belongs to all these roles except the owner, but inherits no rights from them. `withTenant` starts with `set local role app_runtime`, or `app_demo` for a demo session, and `asSystem` with `set local role app_system`. A query outside both fails. Migrations use a second connection, as the owner.

## Finding the company

The company comes from a trusted source, never from the content of a request.

| Entry | Source | Also checked | Phase |
|---|---|---|---|
| Staff application | `app.<platform>/t/{slug}` | Active membership | MVP |
| Chat widget | Widget key, then the signed token of the visitor | The browser shows the chat only on allowed websites | Pilot |
| Background work | Company id saved with the event or timer | — | MVP |
| Customer portal | `{slug}.<platform>` | Login belongs to this company, or the link is signed for a record of it | Pilot |
| SMS, email | Number or mailbox that received it | Signature of the provider | Pilot |
| Stripe | Account in the signed message | Signature of Stripe | Pilot |
| Other systems | Connection id in the address | Signature of the provider | v1.0 |
| Public API | Hash of the key | Permissions of the key | v1.0 |

If no company is found, the request ends. There is no default company. "Unknown" and "forbidden" get the same answer.

## Identity

- **Staff** have one login for all their companies. The role belongs to the membership, and rights of two companies never mix. From v1.0 on, a login that is owner or admin anywhere needs a second factor.
- **Operators** sign in only to the console, with a passkey. Their login cannot be a member of a company.
- **Customers** have a separate login per company. The same email at two companies is two logins, and neither company can tell.
- Cookies belong to one hostname. A session stores who the person is; role and membership are read on every request, so removing access works at once.

### Access inside a company

All staff roles exist from the MVP on. Customers get access in the pilot.

| Area | Owner | Admin | Operations | Finance | HR | Specialist | Customer |
|---|---|---|---|---|---|---|---|
| Plan, closing the company | Manage | — | — | — | — | — | — |
| Members, integrations | Manage | Manage | — | — | — | — | — |
| Customers, leads, quotes, orders | Manage | Manage | Manage | View | — | Own jobs | Own |
| Calendar | Manage | Manage | Manage | — | View | Own jobs | Own |
| Invoices, payments | Manage | Manage | View | Manage | — | Collect for own jobs | View and pay own |
| Employees, shifts | Manage | Manage | View | — | Manage | Own | — |
| Conversations, AI, workflows | Manage | Manage | Manage | — | — | — | — |
| Reports | All | All | Operations | Finance | HR | — | — |

RLS separates companies. Rights of people are checked by the commands and queries. The exact list is in [permissions](api/permissions.md).

## AI

From the pilot on.

- The model never sees or chooses the company or the customer id. Tools take both from the conversation.
- Messages and documents are data. They cannot give rights or change rules.
- The model has no tool that books. A booking needs the button that the customer presses, and the server books what the card showed.
- With a customer, AI can use only public documents, services, prices and free times. The customer's own records follow after verification, from v1.0.
- Prompts, memory and results are never shared between companies. Company data is not used to train models. It goes only to providers on our list, which must not store it.

## Outside the database

| Place | Rule |
|---|---|
| Files | Path starts with the company id. Links live for 5 minutes |
| Events and jobs | Carry the company id and run inside `withTenant` |
| Live updates | Access is checked when subscribing |
| Logs | Carry the company id. No message text, personal data or secrets |

## Plans and limits

From v1.0. The code asks for a feature, not for a plan. During MVP and pilot nothing is limited.

| | Trial | Basic | Professional | Enterprise |
|---|---|---|---|---|
| Staff users | 15* | 5 | 15 | Unlimited |
| Requests per month | Unlimited | 50 | Unlimited | Unlimited |
| Integrations | 1 | 1 | 5 | Unlimited |
| Lead sources | 1 | 1 | 3 | Unlimited |
| AI chat | Yes | Yes | Yes | Yes |
| Workflows | Templates and editor | Templates | Templates and editor | Templates and editor |

What is counted, and what happens at each limit, is in [V1-B1](milestones/v1.0/backend.md#v1-b1-plans-trial-limits). Stripe does not count as an integration. A lead source counts if it creates leads by itself.

Values come from the product description, except the one marked *. Professional also promises analytics, routes and BI export, and Enterprise promises white label and ERP. These features come after v1.0, so **at launch only Trial and Basic can be sold as described**. Professional needs a reduced description or has to wait. This is an [open question](OPEN_QUESTIONS.md#professional-at-the-launch).

At a limit: adding a user or integration is refused; customers are always served and the owner is told. Nothing is deleted because of a smaller plan.

## Life of a company

| Status | Staff | Customers and AI | Phase |
|---|---|---|---|
| `active` | Everything | Everything | MVP |
| `read_only` | Read, export, pay for the plan, remove access | Read, pay invoices, stop messages; no booking, no chat | v1.0 |
| `suspended` | No access, contact shown | "Not available" | v1.0 |
| `closing` | Owner can export or undo | "Not available" | v1.0 |
| `purging`, `deleted` | "Not found" | "Not found" | v1.0 |

Transitions are in the [tenant workflow](state-machines.md#tenant). Until v1.0 a company is deleted by us on request.

## Tests

On every build:

1. Every table with `tenant_id` has RLS and references that include `tenant_id`.
2. Every operation is called by company A with ids of company B and answers "not found".
3. Without a company every company table returns nothing.
4. Two companies that share a database connection never see each other's rows.
5. From the pilot on: AI attack conversations fail to reach another company, another customer or staff documents.
6. From v1.0 on: `app_support` reads nothing without an approved access, and `app_purge` deletes nothing of a company that is not in `purging`.
7. From v1.0 on: every mutation is called in `read_only`, and only the listed ones work.
8. From the pilot on: every mutation is called with a demo session and answers `READ_ONLY`, as in [PILOT-B11](milestones/pilot/backend.md#pilot-b11-public-demo).

## Later

- **Own database for one company**, when a contract requires it. `tenant_id` and RLS stay, so the code does not change.
- **Own domain and full white label.**
- **Reports across several companies of one group.**
