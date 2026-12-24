# MVP: Backend

A company with its team, from a request to a paid invoice. Each story is proven by tests without a screen.

Start with the [milestones page](../README.md): order, decisions for all stories, commands, terms.

## MVP-B1 Project base

As a developer, I start the whole system with one command and get a tested place for new code.

**Status:** Done 2026-12-16 · **Needs:** nothing

**Read first:** [interfaces](../../architecture.md#interfaces), [local stack](../../architecture.md#local-stack), [code structure](../../tech-stack.md#code-structure), [API conventions](../../api/README.md#graphql-conventions), [commands](../README.md#commands)

**Build**
1. Tag the current state as `prototype`. Remove the prototype's pages, server actions, API routes and `prisma/`. Keep the marketing page, `privacy`, `terms` and `src/app/globals.css`.
2. `compose.yaml`: PostgreSQL 17 with `pgvector`, RustFS, Mailpit.
3. `src/platform/db`: Prisma with the standard PostgreSQL adapter in place of the Neon one.
4. `src/platform/commands`: `defineCommand({ name, permission, input, run })`.
5. `src/platform/graphql`: the endpoints `/t/[slug]/graphql` and `/account/graphql`, with the schema files of [docs/api/graphql](../../api/README.md) up to `01-mvp`.
6. The interfaces `FileStore`, `EmailSender`, `EventBus`, `LiveUpdates` and `ErrorReporter`, each with its first adapter, a fake and contract tests.
7. `src/worker.ts`: an empty loop that starts and stops cleanly.
8. `src/platform/config`: reads all settings at the start and checks them. `.env.example` lists each one with its meaning and its local value. Add `!.env.example` to `.gitignore`, because `.env*` is ignored.
9. `GET /health`: `200` if the application reaches the database, otherwise `503`.
10. GitHub Actions: `check`, `test` and `e2e` on every pull request.

Tables: [`idempotency_record`](../../data-model/15-shared-infrastructure.md#idempotency_record)

**Behaviour**
- An operation that is not built yet answers with the top-level error `NOT_IMPLEMENTED`.
- A command gets a context: company, actor, request id, time. It never reads them from the input.
- A command checks the permission, then the input, then runs. A wrong input returns `VALIDATION` with the field.
- `run` and the stored answer are one transaction. A refused or failed command saves nothing, so the same key can be used again.
- Two requests with one key at the same time: the second waits and returns the answer of the first.
- Every request gets an id, as in the [API conventions](../../api/README.md#graphql-conventions). All log lines and reported errors carry it.
- If a setting is missing or wrong, the process stops at the start and names the setting.
- A change without an `Idempotency-Key` is refused. The same key with the same input returns the first answer for 24 hours. With another input it returns `CONFLICT`.
- `SIGTERM` lets the running job finish, for at most 30 seconds.

**Decided**
- Until MVP-B4, tests give the context to the command themselves, and every staff and account operation answers `UNAUTHENTICATED` over HTTP.
- `idempotency_record` is made here without its reference to `tenant` and without a policy. MVP-B2 adds both.
- The GraphQL schema is written in code with Pothos. `npm run check` compares it with the files in `docs/api/graphql` and fails on a difference.
- Files are in S3 online and in RustFS locally, through the same adapter. Only address, bucket and keys differ, and they are settings. `npm run dev` creates the bucket.
- Email goes through SMTP, so SES and Mailpit use the same adapter.
- `npm run check` fails if a module imports the SDK of an outside service.
- The database holds only the description of a file in `file_object`, not its content.
- Sign-up and creating a company do not use `idempotency_record`, because no company exists yet. Unique email and unique address prevent doubles.

**Not here:** tables of the business, sign-in, deployment.

**Done when**
1. After `git clone` and `npm install`, `npm run dev` shows the marketing page, on a machine without a cloud account.
2. A sample command sent twice with one key writes one row.
3. The contract tests of each interface pass with its adapter and with its fake.
4. A form that was refused with `VALIDATION` is accepted with the same key after a correction.
5. Without `DATABASE_URL` the process stops and names the setting.
6. A pull request with a failing test cannot be merged.

## MVP-B2 Companies are separate

As a developer, I cannot show data of one company to another, even by mistake.

**Status:** Done 2026-12-16 · **Needs:** B1

**Read first:** [multi-tenancy](../../multi-tenancy.md), the top of [schema.sql](../../data-model/schema.sql)

**Build**
- `src/platform/tenancy`: `withTenant(companyId, fn)`, `asSystem(fn)` and `findCompany(slug)`.
- `apply_tenant_policy(table)`: a SQL function, made by the migration of MVP-B2, that adds the policy, the rights and the composite key to a company table. Every new company table calls it in its migration.
- The example data with `alpha` and `beta`.

Tables: [`tenant`](../../data-model/01-tenants-and-billing.md#tenant), [`tenant_setting`](../../data-model/01-tenants-and-billing.md#tenant_setting), [`location`](../../data-model/03-organisation-and-hr.md#location)
Operations: `tenant`, `settings`, `tenantSettingSet`, `locations`, `locationSave`, `locationArchive`

**Behaviour**
- `withTenant` opens a transaction, checks that the id is a UUID, sets `app.tenant_id` for this transaction, and gives a database client to the function.
- A call inside another call for the same company uses the same transaction. A call for another company throws.
- Without a company, reads return nothing and writes fail.
- Unknown company, company without access, and record of another company all answer "not found".
- Opening hours are stored per weekday as a list of `{from, to}` in local time, plus exceptions by date:

```json
{
  "weekly": {
    "mon": [{ "from": "09:00", "to": "12:00" }, { "from": "13:00", "to": "17:00" }],
    "tue": [], "wed": [], "thu": [], "fri": [], "sat": [], "sun": []
  },
  "exceptions": [{ "date": "2026-12-25", "name": "Christmas", "hours": [] }]
}
```

- An empty list means closed. Intervals do not overlap, and `to` is later than `from`. `24:00` is allowed as `to`. Work after midnight is an interval of the next day.
- Changing the opening hours or the time zone does not move visits that exist.
- A location with open visits cannot be archived. It returns `GUARD_FAILED`. MVP-B7 adds this check with the table of visits.

**Decided**
- Two database roles besides the owner: `app_runtime` for work inside a company, `app_system` for finding companies and reading the queue.
- The address of a location can be empty only until the owner saves it the first time. `locationSave` always needs it. Companies created since 2026-12-19 have it from `workspaceCreate`; older ones may still be without it.
- The settings of the MVP are a list in code with a type for each key: `onboarding.closed`, true or false, and `company.contact`, the optional phone (at most 30 characters) and email (at most 254) of the company that invoices, their PDF and the emails to customers show (#243). Another key returns `VALIDATION`.
- A company cannot change its name, country or currency itself. Our support does it on request. The currency can change only while the company has no prices, no leads with a value, no orders, no invoices and no payments. Support then also changes the currency of the price list "Standard". After that a new company must be created, because amounts are never converted.
- The last location cannot be archived. It returns `GUARD_FAILED`.

**Not here:** own hostnames of companies (pilot), own databases (later).

**Done when**
1. A test goes through all tables with `tenant_id` and fails if one has no policy or a reference without `tenant_id`. A new table needs no change of the test.
2. Without a company every company table returns zero rows.
3. Two transactions of `alpha` and `beta`, one after the other on one connection, never see each other's rows.

## MVP-B3 Sign-up and sign-in

As an owner, I get a login and a ready company.

**Status:** Done 2026-12-17 · **Needs:** B2, B5

**Read first:** [identity](../../multi-tenancy.md#identity), the paths under `/auth` in [openapi.yaml](../../api/openapi.yaml), [account schema](../../api/graphql/account.graphql)

**Build**
- `src/modules/identity`: sign-up, sign-in, sessions, links by email.
- `src/modules/company`: creating a company.

Tables: [`app_user`](../../data-model/02-identity-and-access.md#app_user), [`auth_identity`](../../data-model/02-identity-and-access.md#auth_identity), [`auth_token`](../../data-model/02-identity-and-access.md#auth_token), [`user_session`](../../data-model/02-identity-and-access.md#user_session), [`terms_acceptance`](../../data-model/02-identity-and-access.md#terms_acceptance), [`account_message`](../../data-model/02-identity-and-access.md#account_message), [`rate_limit`](../../data-model/15-shared-infrastructure.md#rate_limit), [`role`](../../data-model/02-identity-and-access.md#role), [`role_permission`](../../data-model/02-identity-and-access.md#role_permission), [`membership`](../../data-model/02-identity-and-access.md#membership), [`employee`](../../data-model/03-organisation-and-hr.md#employee)
Operations: `account`, `accountSave`, `passwordChange`, `emailChange`, `sessionEnd`, `sessionsEndOthers`, `slugAvailable`, `workspaceCreate`; REST `/auth/sign-up`, `/auth/verify-email`, `/auth/verify-email/resend`, `/auth/sign-in`, `/auth/password/forgot`, `/auth/password/reset`, `/auth/sign-out`

**Behaviour**
- Sign-up stores the login and the accepted version of the terms, and sends the link. Sign-in before verification returns `email_unverified`.
- The link opens a page with a button. The button calls `/auth/verify-email`, which verifies the email and signs the person in. Opening the page alone changes nothing, because mail programs open links to check them. Sign-in with a wrong password never says that an email is not verified.
- The link of a sign-up holds the Argon2id hash of the password that this sign-up chose. Its page asks for this password, and the button sets it with the name of that sign-up. So the click of the owner of an email never sets a password that someone else chose. A wrong password leaves the link working and counts against 5 per link in 15 minutes. A link sent again with `/auth/verify-email/resend` asks for the current password of the login.
- Sign-up with a known email answers like a new one. The owner of the email gets a message that they already have a login.
- If the known email was never verified, the login keeps its name and password, and a new link is sent with the new ones. So nobody can block or prepare the login of another person.
- A new link makes the older links of the same kind invalid. The order is that of the emails, not of sending.
- `POST /auth/password/forgot` answers `202` whether the email has a login or not. It and `POST /auth/verify-email/resend` allow 20 requests per IP in an hour each, then `429` with `Retry-After`.
- Sign-in allows, in 15 minutes, 5 wrong attempts per email and IP, 50 per email from all IPs together, and 50 per IP. Then it answers `429` with `Retry-After`. So who guesses from one address cannot lock the owner out, and guesses spread over many addresses still stop. Each attempt is counted before the password is checked, so requests at the same time cannot pass the limit together. A correct sign-in sets the counts of the email to zero and takes its own attempt back from the count of the IP.
- Emails with links and "already registered" are limited to 3 per address in an hour, together. Above that the answer stays the same, and nothing is sent. Sign-up is limited to 20 per IP in an hour. `emailChange` is limited to 5 per login in an hour, then it returns `RATE_LIMITED` with `too_many_attempts`.
- The IP is the entry of `X-Forwarded-For` that the outermost trusted proxy added. The setting `TRUSTED_PROXIES` counts these proxies, 1 for the load balancer. Entries before it come from the browser and are not trusted. All requests without an IP share one key in every limit per IP, so a missing IP skips no limit. The image writes a warning at start when `TRUSTED_PROXIES` is 0, because then no request has an IP. An IPv6 address counts by its /64 network, and an IPv4 address written as IPv6 as the IPv4 address (#567).
- A `POST` with an `Origin` that is not ours is refused with `403`.
- Absolute addresses in emails come from `APP_URL` and the slug of the company, never from the `Host` header.
- Every answer carries a baseline of browser headers: a `Content-Security-Policy` with `frame-ancestors 'none'`, `Strict-Transport-Security` with subdomains, `X-Content-Type-Options: nosniff` and a `Referrer-Policy`. `X-Powered-By` is not sent. Only the pages of the chat widget may be framed, by the websites that the company allows.
- The session is a random token in the cookie `__Host-session`, which is `HttpOnly`, `Secure`, `SameSite=Lax`, has `Path=/` and no `Domain`. The prefix makes the browser keep it for one hostname, so a company subdomain cannot set or replace it. The database keeps only its hash. The time of last use is saved at most every 5 minutes.
- Changing the password ends all other sessions. Resetting it ends all sessions.
- Operations that ask for the current password allow 5 wrong ones per login in 15 minutes. Then they return `RATE_LIMITED` with `too_many_attempts`. A correct password sets the count to zero.
- `emailChange` needs the current password in `current` when the login has one. So a stolen session alone cannot move the login to another address. A new email becomes active after the button behind its link is pressed. The old address is told.
- `workspaceCreate` creates in one transaction: company, six roles with their permissions, membership of the owner, employee, location "Main" with the address given at creation, with Monday to Friday 09:00 to 17:00. Then the company becomes `active`. The address is required, and its country is the country of the company; otherwise `VALIDATION` on its field. The owner decided this on 2026-12-19 (#234), so the first invoice does not stop on a missing address.
- Creating a company also stores the acceptance of the terms for this company. An older version of the terms returns `VALIDATION`.
- Emails to a login wait in `account_message`. The worker sends them with the repeats of MVP-B5.

| Email | Sent when | Subject |
|---|---|---|
| `verify-email` | Sign-up, new email | Confirm your email |
| `already-registered` | Sign-up with a known email | You already have an account |
| `reset-password` | Reset asked for | Set a new password |
| `password-changed` | Password changed or reset | Your password was changed |
| `email-changed` | Email changed, to the old address | Your email was changed |

**Decided**
- The row in `account_message` holds only the kind of link and the login, and for a sign-up the Argon2id hash of its password. The worker makes the token when it sends the email and saves its hash. So no table and no log holds a usable link or password. Confirming removes the hash from the row.
- `account` finds the memberships and company names of the login with `asSystem`. It then reads the role name of each company inside `withTenant`. This costs one short transaction per company, and only on pages under `/account`. `app_system` gets no right to read roles. `invitation` in MVP-B4 works in the same way.
- A repeated account mutation is safe without a stored answer. `accountSave`, `sessionEnd` and `sessionsEndOthers` give the same result. `emailChange` sends a new link within the limit of emails. `invitationAccept` by the same login returns the membership. `passwordChange` returns `VALIDATION` for `current`, because the password has changed already.
- The version of the terms is a constant next to the terms page.
- Industries are a list in code: `service_and_maintenance`, `retail`, `hospitality`, `logistics`, `manufacturing`, `professional_services`, `other`. The choice changes nothing in the MVP.
- Currencies are a list in code, only with two decimals. All amounts of a company are in its currency.
- Own sessions in the database, without a sign-in library. Passwords with Argon2id.
- The address on the platform has 3 to 40 lowercase letters, digits and hyphens, and starts with a letter. `account`, `admin`, `api`, `app`, `assets`, `auth`, `autoconfig`, `autodiscover`, `billing`, `cdn`, `docs`, `help`, `hooks`, `id`, `login`, `mail`, `mta-sts`, `ops`, `security`, `sso`, `staging`, `static`, `status`, `support`, `t`, `widget`, `wpad` and `www` are reserved, because each address also becomes the hostname `{slug}.<platform>` in the pilot. `none`, `null` and `undefined` are reserved too, so a link built without its company cannot reach a real one (#240; decided by the team in the owner's absence, owner may revisit). It cannot be changed in the MVP.
- If the setting `SIGN_UP_CODE` is present, `workspaceCreate` needs the same value in `invitationCode`. Otherwise it returns `VALIDATION` for this field. This keeps sign-up closed while we test online. The server compares the code in a time that does not depend on where the values differ. `workspaceCreate` allows 10 attempts per login in an hour, wrong ones included. Then it returns `RATE_LIMITED` with `too_many_attempts`.

**Not here:** Google sign-in and second factor (v1.0), login of customers (pilot), plans (v1.0).

**Done when**
1. The whole path from sign-up to an active company works through HTTP, with the link read from Mailpit.
2. If any part of `workspaceCreate` fails, no row of it remains.
3. Two requests for the same address at the same time give one company and one `VALIDATION` error on `slug`.
4. A person who signs up with the unverified email of another person cannot sign in after the owner has verified it. This holds whether they sign up before or after the owner, and also when the owner presses the newest link.
5. A test reads all rows of the identity tables and finds no password, link or session token in readable form.

## MVP-B4 Invitations and permissions

As a developer, I ask one function whether a person may do something.

**Status:** Done 2026-12-17 · **Needs:** B3

**Read first:** [access inside a company](../../multi-tenancy.md#access-inside-a-company), [permissions](../../api/permissions.md), [membership workflow](../../state-machines.md#membership)

**Build**
- `src/platform/permissions`: `authorize(context, permission, record?)` and `scopeFilter(context, permission)` for lists.
- `src/modules/team`: invitations, members, employees.

Tables: [`membership_location`](../../data-model/02-identity-and-access.md#membership_location), [`audit_log`](../../data-model/02-identity-and-access.md#audit_log)
Operations: `me`, `members`, `roles`, `employees`, `employeeSave`, `memberInvite`, `memberReinvite`, `memberInvitationRevoke`, `memberRoleSet`, `memberSuspend`, `memberRestore`, `memberRemove`; account schema `invitation`, `invitationAccept`

**Behaviour**
- Roles: owner, admin, operations, finance, HR, specialist. The table "Default roles" in [permissions](../../api/permissions.md) tells what each may do.
- The ranges "own" and "own locations" are built here for members and employees. The story that creates the table of another record adds its range: MVP-B6, B7 and B8.
- A permission has a range: all, own locations, or own records. A list returns only what is in range. A single record outside the range is "not found".
- "Own" for a specialist: visits assigned to their employee; orders of these visits or created by them; invoices and payments of these orders; customers of these orders; customers and leads that they own.
- Who creates a lead or customer with the range "own" becomes its owner. So the record stays visible to them.
- If a member is limited to locations, this applies on top of the range of the role. It limits orders, visits, invoices and employees. Customers, leads and services have no location.
- A member limited to locations gives members only some of their own locations, also when they change their own role. An empty list, which means every location, returns `VALIDATION` with `required`. A location of others returns `invalid`.
- An employee can work at every location, unless their member is limited to some.
- An email that is already invited or a member returns `CONFLICT`. Inviting a removed member again uses the same member. `memberReinvite` needs a role and clears `is_owner`, so a removed owner never comes back as owner by itself. Only an owner can reinvite with the owner role.
- An invitation is for one email. Accepting needs a login with the same, verified email. Signing up from the link verifies the email and signs the person in. Accepting is a second call.
- `invitation` returns null for a link that is used, withdrawn or older than 7 days. Sending it again makes the old link invalid.
- If the invitation names an employee, the login is linked to them. Otherwise a new employee is created with the name of the login.
- Removing or suspending a member ends their access with the next request. The employee stays, with their past visits.
- `memberRemove` with `reassignToId`, another active member, gives them the open leads. Open visits go to their employee if this employee is free then. Other visits stay where they are. Without `reassignToId` nothing is moved. Leads follow in MVP-B6, visits in MVP-B7.
- An employee with `leftOn` in the past gets no new visits.
- The last owner cannot be removed, suspended or given another role.
- Changes of members and roles are written to `audit_log`.

| Email | Sent when | Subject |
|---|---|---|
| `invitation` | Invited, or invited again | {person} invited you to {company} |

**Decided**
- Roles are fixed. Companies cannot change them before version 2.0.
- Role and membership are read from the database on every request, without a cache.
- Only an owner can make, change or remove another owner. Others get `FORBIDDEN`.
- The invitation email waits in `outbox_event`, also without the link. The token is made when it is sent, as in MVP-B3.

**Not here:** limit of members by plan (v1.0), screen for the audit log (v1.0).

**Done when**
1. A test calls each operation of MVP-B2 to B4 with each role and compares the result with the permissions table. It takes the operations from the schema, so each later story only adds its own.
2. A login with roles in `alpha` and `beta` has in each only the rights of that role.
3. An invitation for one email cannot be accepted by a login with another.
4. A test calls each operation that takes a `subject` with each `SubjectType` and each role. It reaches the record only when the role has the permissions of the type, as in [subjects](../../api/README.md#graphql-conventions), and the record is in the role's range.

## MVP-B5 Status changes

As a developer, I change the status of a record in one way only, and get its history for free.

**Status:** Done 2026-12-17 · **Needs:** B2

**Read first:** [execution rules](../../state-machines.md#execution-rules), [MVP transitions](../../state-machines.md#mvp-transitions)

**Build**
- `src/platform/transitions`: definitions and `transition(context, record, event, data)`.
- `src/platform/events`: the `postgres` adapter of `EventBus`, timers, and the loop in `src/worker.ts`.

Tables: [`state_transition`](../../data-model/15-shared-infrastructure.md#state_transition), [`outbox_event`](../../data-model/15-shared-infrastructure.md#outbox_event), [`timer`](../../data-model/15-shared-infrastructure.md#timer)
Operations: `history`

**Behaviour**
- A definition is a list of `{ from, event, guard, to, effects }`, as in the tables of [state machines](../../state-machines.md).
- `transition` locks the record, finds the row, checks the guard, and saves status, history and event in one transaction.
- `created(context, record)` does the same for a new record: it saves the history with an empty `from` and the event `<table>.created`. Every command that creates a record with a status calls it.
- No row for this status: `INVALID_TRANSITION`. Guard not met: `GUARD_FAILED`, with a key for the text.
- The history of an order also holds the changes of its visits, such as a move in the calendar, "On my way" and "Arrived". `subjectType` tells them apart. Whoever may read the order reads them (#254, decided by team in owner's absence, owner may revisit).
- The same `event_id` again returns the earlier result and changes nothing.
- Events are named `<table>.<event>`, such as `sales_order.confirmed`.
- The worker takes events and due timers every second with `FOR UPDATE SKIP LOCKED`, so several workers can run.
- A handler that fails is repeated after 10 seconds, 1 minute, 10 minutes, 1 hour and 6 hours. After that the event is marked as failed and reported through `ErrorReporter`.
- `npm run events:retry -- <id>` starts a failed event again.
- A timer that fails is tried again every minute.
- Once an hour the worker deletes expired links, sessions, idempotency records and rows of `rate_limit`, each 7 days after its end. It also deletes handled events and finished timers after 30 days. Failed events stay until they are repeated or deleted by us.
- The worker writes the age of the oldest waiting event to the log every minute. MVP-I5 makes an alarm from it.

| Timer | Started by | Sends |
|---|---|---|
| Invitation | Invited, or invited again | `membership.invitation_expired` after 7 days |
| Order not confirmed | Order created by a customer (#237) | `sales_order.request_expired` after 48 hours |
| Hold of a time | Time held, or hold renewed | `appointment.hold_expired` after 10 minutes |
| Invoice due | Invoice issued | `invoice.due_date_passed` at the due time. In the MVP it only writes history |

The story that creates the table also starts its timer.

**Decided**
- Only the rows in [MVP transitions](../../state-machines.md#mvp-transitions) are built.
- An effect on another of our records calls `transition` for it in the same transaction. Only email, PDF and live updates run afterwards. So an order is never confirmed while its visit is not.
- A command that changes several records locks them in this order: order, visits by id, invoices by id, payments by id. This prevents that two commands wait for each other.
- Effects that belong to later phases, such as "reserve stock" or "create task", are left out, not prepared.
- Handlers can run twice and in another order. Each one must give the same result then. This keeps the way open for [another adapter](../../architecture.md#interfaces), such as NATS.
- Cleaning a company table runs inside `withTenant`, one company after another, because `app_system` may not read these tables. `outbox_event` and `timer` are the exceptions.

**Not here:** queue outside the database, editor for workflows (v1.0).

**Done when**
1. `npm run check` compares the definitions with [MVP transitions](../../state-machines.md#mvp-transitions) and fails on a difference.
2. Two different events on one record at the same time: one is applied, the other is checked against the new status.
3. The worker is killed in the middle of 100 events. After a restart every handler has finished, and each result exists once.
4. A timer that fires after the status has changed does nothing.
5. If the second record refuses its event, the first one is unchanged too.
6. Each record with a status has exactly one `created` in its history. The test takes the tables from the workflows.
7. The cleaning leaves no expired idempotency record in `alpha` and `beta`.

## MVP-B6 Leads, customers, services, orders

As a developer, I have the records that daily work needs.

**Status:** Done 2026-12-17 · **Needs:** B4, B5

**Read first:** [lead](../../state-machines.md#lead) and [order](../../state-machines.md#order) workflow

**Build**
- `src/modules/crm`: customers, leads, notes.
- `src/modules/catalog`: services, prices, tax, `calculatePrice(lines)`.
- `src/modules/orders`: orders and their lines.

Tables: [`customer`](../../data-model/04-crm.md#customer), [`customer_contact`](../../data-model/04-crm.md#customer_contact), [`customer_address`](../../data-model/04-crm.md#customer_address), [`lead_source`](../../data-model/04-crm.md#lead_source), [`pipeline`](../../data-model/04-crm.md#pipeline), [`pipeline_stage`](../../data-model/04-crm.md#pipeline_stage), [`lead`](../../data-model/04-crm.md#lead), [`note`](../../data-model/04-crm.md#note), [`catalog_item`](../../data-model/05-catalog.md#catalog_item), [`price_list`](../../data-model/05-catalog.md#price_list), [`price`](../../data-model/05-catalog.md#price), [`tax_rate`](../../data-model/05-catalog.md#tax_rate), [`sales_order`](../../data-model/06-orders-and-scheduling.md#sales_order), [`order_line`](../../data-model/06-orders-and-scheduling.md#order_line), [`document_sequence`](../../data-model/15-shared-infrastructure.md#document_sequence)
Operations: `customers`, `customer`, `customerTimeline`, `customerSave`, `customerArchive`, `leads`, `lead`, `leadSources`, `pipelines`, `leadSave`, `leadMove`, `leadContact`, `leadQualify`, `leadLose`, `leadDisqualify`, `leadReopen`, `notes`, `noteAdd`, `catalogItems`, `catalogItem`, `catalogItemSave`, `catalogItemArchive`, `priceLists`, `priceListSave`, `taxRates`, `taxRateSave`, `pricing`, `orders`, `order`, `orderCreate`, `orderUpdate`, `orderConfirm`, `orderDecline`, `orderCancel`, `orderCustomerCancel`, `onboarding`

**Behaviour**
- This story has no visits, invoices or payments yet. Until MVP-B7, `orderConfirm` returns `visit_missing`. MVP-B7 and B8 add their part to the timeline, the balance, `lifetimeValue`, `needsVisit`, `unbilled`, and the check before archiving a customer.
- Phones are stored as E.164, emails in lower case. Saving a customer with a known phone or email returns `CONFLICT` with the existing customer. If this customer is outside the person's range, only the reason is returned.
- A customer with open orders or unpaid invoices cannot be archived. Archived customers are not in lists, search or choices. Their page and documents stay.
- A lead needs a name, a phone or an email. Without a stage it starts in the first one.
- Qualifying a lead needs a text in `need` and a phone or email. It links the customer with this phone or email, or creates one. Only a customer in the person's range of `customer.read` is linked. A lead shows its customer only to people who may read this customer.
- Moving a lead to a stage sends the event that leads to the status of that stage. If no single event leads there, the move is refused.
- If the status changes in another way, the lead moves to the first stage with this status. A disqualified lead keeps its stage but is not on the board.
- `orderCreate` with a `leadId` wins the lead in the same transaction. It also links the customer of the order to the lead. If the order is cancelled later, the lead stays won.
- The customer of an order cannot be changed. A new address also applies to its open visits. New lines do not change the length of a visit.
- Price of a line = quantity × unit price − discount, then tax on the result. Each step is rounded half up to a cent, per line. Totals are sums of lines.
- The unit price is the one of the service, unless a person enters another. Quantity is above zero, and the unit price is zero or more. A discount is an amount, at most quantity × unit price. The database checks the same. From PILOT-B4 on, the price limits of quotes also count here.
- The tax rate is the one valid today in the time zone of the location. A new rate is a new row with its first day. Existing lines keep their rate.
- A line copies name, price and tax rate of the service. `orderUpdate` can change lines until the order is `completed`.
- Order numbers are `SO-1`, `SO-2`, and so on per company.
- An order that is `requested` for 48 hours is cancelled by a timer. `expiresAt` shows when. Only a request of a customer expires; an order a member enters waits until its visit is planned or it is cancelled (decided by the team in the owner's absence on 2026-12-19, #237; the owner may revisit).
- `customerTimeline` joins, newest first: created leads and orders, changes of their status, visits, issued invoices, payments and notes. Each person sees only entries in their range.
- Balance of a customer = balances of their issued invoices − money taken for orders and not yet on an invoice. `lifetimeValue` = payments that are not returned.

**Decided**
- A new company gets: one pipeline with the stages New, Contacted, Qualified, Won and Lost; the sources Phone, Email, Website, Referral and Other, of the kinds `phone`, `email` and, for the last three, `manual`, because a member chooses them by hand; one price list "Standard"; one tax rate of 0%.
- A tax rate has the country of the company as `jurisdiction` and `standard` as `taxCategory`. A company has one valid rate at a time.
- A service needs a name, a duration and a price. The price can be zero.
- Stages have no time limit in the MVP, so `firstResponseDueAt` stays empty.
- Notes cannot be changed or deleted.
- `catalogItemSave` with `price` writes the price into the list "Standard".
- Only services can be ordered in the MVP. Each line has the fulfilment `appointment`.
- `orderCustomerCancel` and `orderCancel` are always free of charge in the MVP.
- `onboarding` counts steps from the saved data: address and opening hours saved, one service, tax saved, one employee or invitation besides the owner. A location with an address counts for the first step, also the address given at creation (#234).
- Search finds parts of words in name, phone, email and order number, and in the job name of an order.
- An order can have an optional job name, such as "Kitchen faucet replacement", of at most 200 characters (`ORDER_NAME_MAX`). It is shown in the order list, in the heading of the order, on the invoice page and PDF, and in the subject and text of the invoice email. Empty clears it; left out in `orderUpdate`, it stays. Owner's decision of 2026-12-19 (issue #236).

**Not here:** quotes, tasks, import, merging, hold and rework of orders (pilot), tags, own stages and fields, bundles (v1.0), stock (later).

**Done when**
1. A table of 20 hand-calculated examples, some with a tax of 8.875%, gives the same totals through `pricing`, `orderCreate` and later the invoice.
2. Changing a price leaves existing orders as they are.
3. Creating an order twice with one key gives one order, and the lead is won once.
4. Two orders created at the same time get different numbers.
5. A specialist who creates a lead, a customer and an order can open all three.

## MVP-B7 Free times and booking

As a developer, I can promise a time, and nobody else gets it.

**Status:** Done 2026-12-17 · **Needs:** B6

**Read first:** [appointment workflow](../../state-machines.md#appointment)

**Build**
- `src/modules/schedule`: free times, visits, time off.

Tables: [`appointment`](../../data-model/06-orders-and-scheduling.md#appointment), [`appointment_assignment`](../../data-model/06-orders-and-scheduling.md#appointment_assignment), [`time_off`](../../data-model/03-organisation-and-hr.md#time_off)
Operations: `slots`, `appointments`, `appointment`, `appointmentHold`, `appointmentConfirm`, `appointmentReschedule`, `appointmentReassign`, `appointmentCancel`, `timeOff`, `timeOffSave`, `timeOffDelete`, `appointmentDepart`, `appointmentArrive`, `appointmentStart`, `appointmentFinish`, `appointmentReturnNeeded`, `appointmentCustomerAbsent`, `scheduleChanged`

**Behaviour**
- Free time of an employee = opening hours of the location − time off − visits and valid holds. The whole duration must fit.
- A visit at an address is `on_site`. A visit without one is `on_premises`, at the location. "On my way" and "arrived" exist only for `on_site`.
- `slots` returns at most 50 start times in steps of 15 minutes, from now on, the earliest first, with the free employees.
- `appointmentId` in `slots` names a hold or visit that is being moved. Its own time then counts as free.
- Duration = sum of the durations of the services. Each line counts once, whatever its quantity. `durationMinutes` replaces the sum, for a long job or a short return visit.
- A person can also choose a start that is not in the list, if it passes the same checks. A start more than 15 minutes ago is refused.
- A time can be held before the order exists. `appointmentHold` with the `id` of a hold changes its time, employees or order and starts the 10 minutes again. The old time is free at once.
- `employees` of a free time are alternatives: each of them can do the visit alone.
- The path of a new visit: `orderCreate`, `appointmentHold` with the order, `orderConfirm`. Confirming the order also confirms its held visits. An order without a held visit cannot be confirmed.
- Another visit for an order in `confirmed` or `in_progress`: `appointmentHold` with the order, then `appointmentConfirm`.
- A taken time returns `CONFLICT`. An expired hold returns `GUARD_FAILED`.
- The first started visit moves the order to `in_progress`. When a visit is finished, no other visit of the order is open, and no return visit is missing, all open lines are fulfilled, and the order becomes `completed`.
- After "return needed" the order stays `in_progress` until a visit with `followUpOfId` is finished.
- After "customer absent" the order keeps its status and needs a new visit. This step is refused before the start time of the visit.
- The note of "finish" and the reasons of "return needed" and "customer absent" are saved as notes on the order.
- Cancelling an order cancels its open visits. Cancelling the only visit leaves the order `confirmed`, and it needs a new visit.
- While a visit is `in_progress`, its order cannot be cancelled. The visit must first end with "finish" or "return needed". After the first visit has started, only the company can cancel.
- The filter `needsVisit` of `orders` finds orders in `confirmed` or `in_progress` without an open visit.
- A visit in `scheduled` or `en_route` can be moved. Moving to another time and another employee is one step.
- Time off can be saved over existing visits. The visits stay, and the calendar marks them. New visits in this time are refused.
- Steps sent late carry `occurredAt`. It cannot be more than 5 minutes in the future or more than 24 hours old. A time up to 5 minutes ahead counts as now.

**Decided**
- Double booking is prevented by the exclusion constraint of the database, not by a check in code alone.
- Time off is approved when it is saved, because only the office enters it. Kinds: vacation, sick, unpaid, other.
- `TimeOff.kind` is shown only to people with `shift.manage`. Others get `absent`, because sick leave is health data.
- `notify` in `appointmentReschedule` has no effect in the MVP. The customer is told by phone.
- Booking and saving time off lock the employee first, so both cannot pass at the same time.
- All employees can do all services. Skills, shifts and travel time come in the pilot.
- A visit has one or more employees. Each of them must be free.
- Every step from `scheduled` to finished can be skipped except start: "on my way" and "arrived" are optional.
- `scheduleChanged` uses `LiveUpdates`. Its first adapter needs one separate database connection per process.

**Not here:** reminders, confirmations by email, calendar feeds, shifts (pilot), routes and position.

**Done when**
1. 100 requests at the same time for one time of one employee give one hold and 99 `CONFLICT`.
2. On both days of the year when the clock changes, the free times match the opening hours in local time.
3. A hold is free again at most 5 seconds after it expires.
4. A visit moved to a time with time off is refused and stays where it was.
5. An order with two visits is completed only after both are finished.
6. A hold made before the order becomes the visit of this order, and no second hold exists.
7. An order with a held visit is confirmed together with this visit.
8. The free times for moving a visit contain its present time.

## MVP-B8 Invoices and recorded payments

As a developer, I keep invoices that an accountant accepts.

**Status:** Done 2026-12-17 · **Needs:** B6, B7

**Read first:** [invoice](../../state-machines.md#invoice) and [payment](../../state-machines.md#payment) workflow, [finance](../../data-model/07-finance.md)

**Build**
- `src/modules/finance`: invoices, payments, balance, PDF.
- `src/modules/files`: upload, download, attachments.

Tables: [`invoice`](../../data-model/07-finance.md#invoice), [`invoice_line`](../../data-model/07-finance.md#invoice_line), [`payment`](../../data-model/07-finance.md#payment), [`payment_allocation`](../../data-model/07-finance.md#payment_allocation), [`file_object`](../../data-model/15-shared-infrastructure.md#file_object), [`attachment`](../../data-model/15-shared-infrastructure.md#attachment)
Operations: `invoices`, `invoice`, `invoiceSave`, `invoiceIssue`, `invoiceSend`, `invoiceDiscard`, `invoiceVoid`, `payments`, `payment`, `paymentRecordOffline`, `paymentReturned`, `uploadCreate`, `attachments`, `attachmentAdd`, `attachmentRemove`

**Behaviour**
- When an order becomes `completed`, a draft invoice is created with the lines that are not on another invoice. Void invoices do not count. A person checks and issues it.
- An order with a total of zero gets no invoice and is `closed` at once.
- `invoiceSave` without an `id` makes a draft by hand: for an order, such as after a void invoice, or for a customer alone. Its lines are services or free text with a price. Free text gets the tax rate of the company.
- An order can be billed by hand from its confirmation on, before its visit is finished: `confirmed`, `in_progress`, `on_hold` or `completed`. Owner's decision of 2026-12-19 (#235), for a deposit, a phone job or materials. A `requested` or `closed` order returns `VALIDATION` with `invalid` on `orderId`. When the order is completed later, its draft takes only the lines that are left, and with none left it gets no draft.
- A line of an invoice names its order line in `orderLineId`. An order line is billed when it is on an invoice that is not void, drafts included. It is always billed as a whole, also if the quantity on the invoice was changed. A line that is already billed returns `VALIDATION` with `taken`, and a line of another order returns `invalid`.
- A line that is taken off a draft is open again, and the order is not closed. Work that is given away stays on the invoice with a discount.
- Issuing gives the next number, `INV-1`, `INV-2`, and so on, and freezes the invoice. It needs a total above zero and an address of the location. An invoice without an order uses the oldest location.
- The worker then makes the PDF once and sends it to the customer's main email. `sentTo`, `sentAt` and `sendFailedAt` show the result. Without an email the invoice is issued, and nothing is sent.
- `invoiceSend` sends the same PDF again, also to another address. It makes no new version.
- Due date = issue date + 14 days, in the location's time zone. "Overdue" is calculated, not stored as a status.
- Balance = total − payments that are not returned. It is calculated again on every change.
- The location of an invoice is the one of its order, otherwise the oldest one. The location of a payment is the one of its order, otherwise of the first invoice that it pays, otherwise the oldest one.
- A recorded payment is `succeeded` at once. It is cash, a check or a bank transfer, never a card or wallet: `OfflinePaymentMethod` has no other values. It names its invoices and amounts. Their sum equals the payment, and no invoice can get more than its balance.
- Every invoice of a recorded payment and its order belong to `customerId`. Otherwise the answer is `VALIDATION` with `invalid`. `receivedOn` cannot be in the future in the time zone of the location. Otherwise the answer is `VALIDATION` with `time_future`.
- If the final invoice of the order is not issued yet, the payment names the order instead. It cannot be more than the balance of the order. Issuing the invoice of this order puts the money on it in the same transaction, the oldest payment first.
- Balance of an order = balance of its issued invoices + the price of its lines that no issued invoice bills yet, tax included − money taken for the order that is on no invoice yet. Before the first invoice that is total − money taken for the order. A cancelled order has the balance zero (#118).
- If an order with money is cancelled, the money stays visible as not used. The office gives it back and records this with `paymentReturned`.
- `paymentReturned` takes a payment back, for a bounced check or a wrong entry. The invoice is open again. An order that is already `closed` stays closed.
- `invoiceVoid` works only without payments, and needs a reason. The number stays used.
- When an order has at least one paid invoice, none in `draft`, `open` or `partially_paid`, and no line that is not billed, it is `closed`.

| Email | Sent when | Subject |
|---|---|---|
| `invoice` | Invoice issued | Invoice {number} from {company} |

**Decided**
- The upload link signs the type and the declared size, so the file store refuses a file of another type or size.
- The file is checked when it is attached. The server first asks the file store for its size and refuses a size other than the declared one. Then it copies the file to a key that no upload link reaches, checks the size of the copy again, and reads only its first bytes for the type, never the whole file. The upload is deleted after the attachment commits. A file that is not attached within 24 hours is deleted, with both of its keys.
- Attachments are `INTERNAL` in the MVP, because customers have no access.
- A file that is not checked yet is attached only by the person who uploaded it. A checked file is attached again only by a person who may read a record that has it. Knowing the id of a file gives nothing.
- A payment shows only the invoices that the person may read, and an invoice only such payments.
- The address on the invoice is the one of the order, otherwise the first one of the customer.
- The number is taken in the same transaction that issues the invoice. If issuing fails, the number is free again.
- The PDF has: name and address of the company, number, dates, customer, lines, tax, total, balance. A logo comes in the pilot.
- Only a checked file can be opened.

**Not here:** card payments, credit notes, deposits, reminders, write-off, receipts, emails that come back later (pilot), malware scan (v1.0).

**Done when**
1. 50 invoices issued at the same time have 50 numbers without a gap.
2. A test with 1,000 random sequences of payments and returns always gives the calculated balance.
3. An issued invoice cannot be changed through any operation.
4. A file that claims to be a PDF but is not is refused.
5. Cash taken during the visit is on the invoice as soon as it is issued. If it covers the total, the invoice is `paid` and the order `closed`.
6. If the email service is down, the invoice is issued, and the email follows when the service is back.
7. A voided invoice is replaced by a new draft with the same order lines. The order closes when the new invoice is paid, and not before.
