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
| `app_support` | From v1.0: read the listed tables and columns of one company while its approved support access has not ended |
| `app_purge` | Delete rows of one company while it is in `purging`, or of an old copy of the demo company (pilot), and read only `tenant_id`. From MVP-I5 |
| `app_demo` | From the pilot: read the demo company for a demo session. No right to change |
| Owner of the schema | Change the structure, only during a release |

Each process connects with its own database login. A login belongs only to the roles that its process needs, and inherits no rights from them. So one injected query cannot switch to a role of another process.

| Process | Database login belongs to |
|---|---|
| Web application and worker | `app_runtime`, `app_system`, and from the pilot `app_demo` |
| Purge job (`npm run company:purge` in the release task, and from the pilot `npm run demo:purge` every night) | `app_purge` |
| Operator console | `app_operator`, `app_support` |
| Reading uploaded files | No login. It gets the file and returns text |
| Migrations | Owner of the schema, only during a release |

`withTenant` starts with `set local role app_runtime`, or `app_demo` for a demo session, and `asSystem` with `set local role app_system`. A query outside both fails.

A migration runs as the owner of the schema, which is no superuser online, and company tables force row level security. So a data statement of a migration on a company table sees no rows there, although it sees all of them locally. A migration must not count on seeing rows. Prefer to apply a rule that old rows need at runtime, in the company's transaction, when the row is next used. A migration that must change old rows turns forcing off for its data step with `NO FORCE ROW LEVEL SECURITY`, turns it on again in the same migration, and checks at its end that the tables force it, as `20261223150000_handoff_closed_rls` does (#535). A test runs it as an owner without superuser and BYPASSRLS, as online.

Uploaded PDF, DOCX and CSV files are read in a process without database credentials, from the pilot on. A parser that runs foreign code then reaches no data.

`$queryRawUnsafe` and `$executeRawUnsafe` are allowed only in a fixed list of files, which take names from fixed maps. A lint rule fails the build in every other file.

## Finding the company

The company comes from a trusted source, never from the content of a request.

| Entry | Source | Also checked | Phase |
|---|---|---|---|
| Staff application | `app.<platform>/t/{slug}` | Active membership | MVP |
| Chat widget | Widget key, then the signed token of the visitor | The browser shows the chat only on allowed websites. The key is public and no access control, so the limits of [PILOT-B1](milestones/pilot/backend.md#pilot-b1-conversations) protect the cost | Pilot |
| Background work | Company id saved with the event or timer | — | MVP |
| Customer portal | `{slug}.<platform>` | Login belongs to this company, or the link is signed for a record of it | Pilot |
| SMS, email | Number or mailbox that received it | Signature of the provider | Pilot |
| Stripe | Account in the signed message | Signature of Stripe | Pilot |
| Other systems | Connection id in the address | Signature of the provider | v1.0 |
| Workflow hook | Hash of the key in `Authorization` | The workflow is enabled | v1.0 |
| Job application | `{slug}.<platform>` | Public token of an open vacancy of this company | Later |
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
- AI text is shown as plain text. It never loads a remote image. A link can point only to our hosts and to the hostname of the company, because a link or image could send data of the conversation to another address.
- Prompts, memory and results are never shared between companies. Company data is not used to train models. It goes only to providers on our list, which must not store it.

## Outside the database

| Place | Rule |
|---|---|
| Files | Path starts with the company id. Links live for 5 minutes |
| Events and jobs | Carry the company id and run inside `withTenant` |
| Live updates | Access is checked when subscribing. A stream closes on sign-out, on a change of the membership, at the end of support access and on a change of the company status. Otherwise access is checked again every 60 seconds |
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

Transitions are in the [tenant workflow](state-machines.md#tenant). Until v1.0 a company is deleted by us on request: `closing` for 30 days, then `purging` and `deleted`, as in [operations](operations.md#deleting-a-company). Until then, staff of a `closing` company can only read: writes, upload links and invitations are refused. In `purging` and `deleted` staff get "Not found" (#114). From `closing` on, the company is "Not available" to customers: its chat button goes away, and no invoice or invitation email is sent. Timers fire and events are handled while it is `closing`, so a closing that is undone leaves the company consistent; in `purging` and `deleted` none fire or run, so nothing is written behind the purge (#325).

## Tests

On every build:

1. Every table with `tenant_id` has RLS and references that include `tenant_id`.
2. Every operation is called by company A with ids of company B and answers "not found".
3. Without a company every company table returns nothing.
4. Two companies that share a database connection never see each other's rows.
5. From the pilot on: AI attack conversations fail to reach another company, another customer or staff documents.
6. `app_purge` deletes nothing of a company that is not in `purging` and is not an old copy of the demo company, and reads no column but `tenant_id`, and of `tenant` the id, status, `is_demo` and address (MVP-I5, PILOT-B11). From v1.0 on: `app_support` reads nothing without an approved access, and reads no closed table or column with one.
7. From v1.0 on: every mutation is called in `read_only`, and only the listed ones work.
8. From the pilot on: every mutation is called with a demo session and answers `READ_ONLY`, as in [PILOT-B11](milestones/pilot/backend.md#pilot-b11-public-demo).

## Later

- **Own database for one company**, when a contract requires it. `tenant_id` and RLS stay, so the code does not change.
- **Own domain and full white label.**
- **Reports across several companies of one group.**
