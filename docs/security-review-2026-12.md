# Security review, December 2026

Review of the specifications in `docs/` and of the code on `main` at commit `2fadf90` (after MVP-I4). Date: 2026-12-17.

## Scope and method

| Part | What was read |
|---|---|
| Specifications | `multi-tenancy.md`, `architecture.md`, `tech-stack.md`, `state-machines.md`, `data-model.md` and `data-model/*`, `api/README.md`, `api/permissions.md`, `api/openapi.yaml`, `api/graphql/**`, `milestones/{mvp,pilot,v1.0}/{backend,integration}.md`, `OPEN_QUESTIONS.md` |
| Code | `src/` (identity, team, crm, finance, files, schedule, transitions, GraphQL server, platform adapters, worker), `prisma/` and its migrations, `docker/`, `compose.yaml`, `next.config.ts`, `package.json`, `package-lock.json`, `.github/workflows/ci.yml` |
| Not covered | `docs/tools` (build tooling of the documents), wireframes, the online AWS setup, penetration tests against a running system |

Each finding names a file and a line or section. The main findings were checked again against the text. The open redirect (C-02) was reproduced with Node.js. The dependency numbers come from `npm audit --omit=dev`.

Severity:

| Level | Meaning |
|---|---|
| Critical | Can be used now, without an account, against all companies |
| High | Breaks a rule of [multi-tenancy](multi-tenancy.md) or lets one person act as another |
| Medium | Breaks a permission inside one company, leaks personal data, or costs money |
| Low | Defence in depth, a gap of a later phase, or a contradiction between documents |

## Summary

| | Critical | High | Medium | Low |
|---|---|---|---|---|
| Specifications | 0 | 4 | 18 | 24 |
| Code | 1 | 1 | 12 | 14 |

The isolation between companies is designed and built well: RLS with `FORCE`, composite foreign keys with `tenant_id`, a `NOINHERIT` login, the company taken from the URL and checked against membership, and the test "company A with ids of company B" on every build. No finding lets one company read another company's data through the application.

The risks are in four places:

1. **Outdated `next`.** Version `16.2.10` has critical advisories that need no sign-in (C-01).
2. **Permissions inside one company.** Operations that take a `subject` check only their own permission, not the permission of the record type. This gap is in the specification (S-01) and in the code (C-04, C-06, C-07).
3. **Bearer tokens for customers.** Signed links never expire and cannot be revoked (S-02). An unverified visitor can write to an existing customer (S-03).
4. **Small gaps in sign-in.** An open redirect (C-02), a race around the attempt limit (C-03), and a sign-up link that does not prove who chose the password (C-05).

The [to-do list](#to-do) at the end lists the code fixes that are small and local. The spec changes need a decision of the owner, because several of them change a decided rule.

## Specifications

### High

#### S-01. Operations with `subject` skip the permission of the record type

- **Where:** `api/graphql/staff/01-mvp.graphql:94` (`history`), `:301` (`attachments`), `:307` (`attachmentAdd`), `:534` (`notes`); `02-pilot.graphql` (`tasks`, `customerMessages`); `data-model/15-shared-infrastructure.md:38` ("Checked by the command, no foreign key").
- **What the spec says:** each operation has one `@auth` permission, such as `file.read` or `history.read`. HR, Finance and Specialist hold these permissions. `api/README.md` § "Nested fields" covers fields of a returned type, but no rule covers a record that is passed as an argument.
- **Scenario:** HR has no `invoice.read`, but calls `attachments(subject: {type: INVOICE, id})` and reads invoice files. Finance calls `attachments(subject: {type: CANDIDATE, ...})` and reads CVs. A Specialist calls `attachmentAdd(..., visibility: CUSTOMER)` on a record outside their own range and shows an internal file in the portal.
- **Change:** add to `api/README.md`: "An operation with `subject` also needs the read permission of the subject type, and the record must be in the caller's range. Otherwise it answers `NOT_FOUND`. Adding a note or file needs the manage permission of the subject type." Extend MVP-B4 "Done when" to call each subject operation with every `SubjectType` for every role.

#### S-02. Signed customer links never expire, cannot be revoked, and can change data

- **Where:** `milestones/pilot/backend.md:272-273` ("The token contains the id of the record and a signature made with `LINK_SIGNING_KEY`. Nothing is stored"), `:482` (a visit link can move or cancel the visit), `api/graphql/portal.graphql` (`quoteAccept`, `checkoutStart`, `orderCancel`, `visitReschedule` with `token`).
- **Scenario:** links travel in SMS and email. They are forwarded, kept by mail scanners, and written to load balancer and CDN access logs as part of the path. Anyone with a link can cancel or move a visit, or accept a quote, which records a binding agreement. The only revocation is a new `LINK_SIGNING_KEY`, which breaks every link of every company. Links still work after `customerAnonymise` and `customerMerge`.
- **Change:**
  - The token signs `key_id`, `tenant_id`, `kind`, `record_id`, an expiry and a `link_version`.
  - Expiry per kind: a visit link until the visit ends; a quote link until `valid_until`; an invoice link until 90 days after it is paid.
  - Store `link_version` on the record. Raise it on resend, reschedule, revision, anonymise and merge.
  - Accept two keys during a key change.
  - Send `Referrer-Policy: no-referrer` on link pages. Remove link paths from access logs.

#### S-03. An unverified visitor can write to an existing customer

- **Where:** `milestones/pilot/backend.md:174` ("If the phone or email belongs to a known customer, the order goes to this customer … A new address is added"), `:47` (booking stores the SMS sentence as consent), `api/openapi.yaml` `/widget/proposals/{id}/confirm`.
- **Scenario:** a visitor types the phone number of another person. The result is an order and a visit on that person's record, a new address chosen by the visitor, possible late-cancel fees on that person's invoices, and stored SMS consent that the owner of the number never gave. Consent from an unverified source is a legal risk for the company (TCPA in the USA). Marking such a conversation as spam can also block the victim's contact.
- **Change:**
  - Without a code (V1-B8) or a portal session, create a new customer, mark it as a possible duplicate, and add a merge task for staff. Never add addresses to the existing customer.
  - Store SMS consent only for a number that was proven by a code or by a reply to a confirmation SMS.
  - A spam block applies to the visitor token. It applies to a phone or email only if that contact was verified.
  - Consider moving the code check of V1-B8 to the pilot for this.

#### S-04. The SSO schema allows takeover of a company and of other logins

- **Where:** `api/graphql/staff/08-enterprise.graphql:68-75` (`SsoConnectionInput` with `issuer`, `metadataXml`, `defaultRoleId: ID!`), `:115-117` (`sso.manage`, held by Owner and Admin), `api/openapi.yaml` `/auth/sso/{tenantSlug}/callback`, `data-model/02-identity-and-access.md` (`sso_connection`, unique per `(tenant_id, email_domain)`, no verification).
- **Phase:** v2.0, but the schema already exists, so the rules belong in it now.
- **Scenario:**
  1. An Admin sets `defaultRoleId` to the Owner role. Every user of the identity provider becomes an owner. This gets around the rule that only an owner makes another owner (`mvp/backend.md:212`).
  2. Staff logins are global. If an assertion is matched to a login by email, an Admin of company A runs their own identity provider, asserts the email of an owner of company B, and takes over that login.
  3. SCIM can create and remove members, the last owner included.
- **Change:** an SSO identity is keyed by `(tenant_id, issuer, subject)` and is never matched to an existing login by email. A domain is verified by a DNS record and is unique on the platform. `defaultRoleId` cannot be Owner or Admin. SCIM cannot create, change or remove owners. Add `ssoConnectionSave`, `ssoEnforce` and `scimTokenCreate` to the list of operations that need a fresh confirmation and to the permissions that an API key can never have.

### Medium

#### S-05. One database login can switch to every role

- **Where:** `multi-tenancy.md` § Isolation ("This user belongs to all these roles except the owner").
- **Scenario:** RLS stops a forgotten filter. It does not stop injected SQL. One SQL injection, or code execution in a file parser of the worker, can run `set local app.tenant_id = '<other>'` or `set role app_support` / `app_purge`. The worker parses uploaded PDF, DOCX and CSV files, and the malware scan comes only in v1.0. Rule 1 of multi-tenancy then depends on the absence of any injection.
- **Change:** use separate database logins per process. The web application gets `app_runtime` and `app_system`. Only the purge job gets `app_purge`. Only the console deployment gets `app_operator` and `app_support`. Run file parsing in a process without database credentials. Add a lint rule that fails the build on `$queryRawUnsafe` and `$executeRawUnsafe` outside a list of allowed files.

#### S-06. A person who can edit an order can set any price

- **Where:** `milestones/mvp/backend.md:306` ("The unit price is the one of the service, unless a person enters another"), `01-mvp.graphql:791-799` (`OrderLineInput.unitPrice`, `discount`), `:841-842` (`order.manage`, Specialist included). Quotes have approval limits (`pilot/backend.md:268-269`). Orders and invoices have none.
- **Scenario:** a Specialist creates an order at 1 cent a unit, or changes the lines of an order that came from an accepted quote. The invoice follows. With `payment.collect` the Specialist takes the full price in cash and records the low one.
- **Change:** apply the quote limits of PILOT-B4 to `orderCreate`, `orderUpdate` and `invoiceSave`. Above the limit, answer `APPROVAL_REQUIRED`. Freeze the lines of an order from a quote unless the caller has `quote.approve`. Write price changes to `audit_log`.

#### S-07. API keys reach everything and outlive their creator

- **Where:** `milestones/v1.0/backend.md:299` ("The range of a key is always 'all'"), `:300` (the forbidden list), `:321` ("It stays when the person who made it leaves").
- **Scenario:** an Admin limited to one location creates a key and reads all locations. An Admin who is about to leave creates a key with every permission an Admin can give. After removal the key still works and has no expiry. Workflows check the current rights of their author (`v1.0/backend.md:164`); keys do not.
- **Change:** the range of a key is the range of its creator. On each request the key uses the intersection of its permissions and the current permissions of its creator. When the creator leaves or loses `api.manage`, the key stops and the owners are told. Add `sso.manage`, `analytics.export`, `integration.manage` and `audit.manage` to the forbidden list. Give keys an expiry of at most 1 year by default.

#### S-08. Stored idempotency answers keep secrets in plain text

- **Where:** `api/README.md:40` (the first answer is stored and repeated), `data-model/15-shared-infrastructure.md` (`idempotency_record.response`). This contradicts `data-model.md:152` ("Tokens, API keys and passwords are stored only as hashes").
- **Scenario:** `apiKeyCreate`, `webhookSecretRenew`, `workflowHookRenew`, `biCredentialCreate` and `scimTokenCreate` return a secret once. That answer stays in the database for 24 hours, and longer until cleaning. It is in backups, and `app_support` can read it.
- **Change:** a command that returns a secret stores its answer with the secret replaced by `null`. A repeat answers "shown once, create a new one". Extend the test in V1-B5 to `idempotency_record`.

#### S-09. `app_support` can read every company table

- **Where:** `multi-tenancy.md` (database roles), `milestones/v1.0/backend.md:503-504` ("Export, keys, the content of files and the log of the company are closed for support"), `:515`.
- **Scenario:** the exclusions are in the application code only. A query that runs as `app_support` reads `api_key`, `idempotency_record`, `audit_log`, `sso_connection` and `workflow`.
- **Change:** grant `app_support` an explicit list of tables and columns. Add a test that the excluded tables are unreadable as `app_support`.

#### S-10. The database check on support access allows emergency access by one operator

- **Where:** `data-model/02-identity-and-access.md:300` (`check not is_emergency or approved_by_operator is null or approved_by_operator <> requested_by`).
- **Scenario:** an emergency row with `approved_by_operator` null and `approved_at` set passes the check. A bug or a direct insert gives one operator two hours of access without a second operator.
- **Change:** if `approved_at` is set and `is_emergency` is true, require `approved_by_operator is not null and approved_by_operator <> requested_by`. Add a limit on `expires_at`: 2 hours after approval for emergencies, 7 days otherwise.

#### S-11. Incoming email and SMS trust the sender

- **Where:** `milestones/pilot/backend.md:567-568` ("An email answer finds its conversation through the signed address in `Reply-To`, then through the headers of the email … An answer of the office goes the way on which the customer wrote last").
- **Scenario:** an outsider writes to `hello@{slug}.<platform>` with `In-Reply-To` of another customer's thread. The message joins that conversation. The next staff answer, with an address, invoice or quote link, goes to the outsider. The provider signature only proves that SES delivered the mail, not who sent it.
- **Change:** match a conversation by headers only if SES reports DMARC pass and the sender is a contact of the conversation's customer. Otherwise start a new conversation marked "sender not verified". Make Message-IDs random, with at least 128 bits.

#### S-12. Portal mutations marked `public` also take a record id

- **Where:** `api/graphql/portal.graphql:183-184` (`quoteAccept(token: String, quoteId: ID, ...) @auth(permission: "public")`, `quoteDecline` the same, without a description). Other dual operations at least say "Needs a token, or a sign-in and an id".
- **Scenario:** an implementation that follows the directive runs the `quoteId` branch without a session. Anyone who knows a quote id accepts or declines it.
- **Change:** split each into two operations: `quoteAcceptByToken(token)` with `public`, and `quoteAccept(id)` with `customer`. Do the same for `quoteDecline`, `checkoutStart`, `orderCancel`, `visitReschedule` and `slots(visitId)`.

#### S-13. Portal `verificationSend` is public and has no story

- **Where:** `api/graphql/portal.graphql:485-486` (`verificationSend(contact: String!)`, `verificationConfirm`, both `public`). They are not in the `NOT_IMPLEMENTED` list of PILOT-B7 (`pilot/backend.md:501`). Only the widget version has rules (V1-B8).
- **Scenario:** a public operation that sends a code to any phone is a target of SMS pumping (toll fraud), paid by the company's Twilio account. A 6-digit code without a limit can be guessed.
- **Change:** add both to the `NOT_IMPLEMENTED` list of PILOT-B7, or give them the rules of V1-B8: code only to a stored contact, 3 per hour per contact, limits per company and per IP, the same answer for known and unknown contacts.

#### S-14. The public job application takes the company from an id in the path

- **Where:** `api/openapi.yaml` `POST /apply/{vacancyId}` (`security: []`), `resume_upload_id`, `answers` with `additionalProperties: true`; `data-model/03-organisation-and-hr.md` (`vacancy.public_token`, which the API does not use). The entry is missing in `multi-tenancy.md` § "Finding the company".
- **Scenario:** the company comes from request content, against the rule. An anonymous applicant cannot get an upload id, because `uploadCreate` needs `file.manage`, so either a public upload is added later without rules, or the applicant points to an existing file of the company. No limits are set for this public intake of personal data.
- **Change:** use `/apply/{publicToken}` on the company hostname. Add a public upload bound to that token, with type and size checks, a malware scan and a 24-hour expiry. Allow 10 applications per IP per hour. Refuse closed vacancies. Limit `answers` with `maxProperties` and `maxLength`.

#### S-15. Refunds have no idempotency key towards Stripe

- **Where:** `data-model/07-finance.md:125-141` (`refund`: no `idempotency_key`, no unique `provider_ref`), `pilot/backend.md:363` ("Our payment id is the idempotency key of each request to Stripe").
- **Scenario:** if the payment id is the key, a second partial refund of the same payment collides at Stripe. If each attempt gets a new key, a worker that stops after Stripe answers but before the save refunds twice. No rule at the database level keeps the sum of refunds at or below `captured_amount`.
- **Change:** add `refund.idempotency_key` (the refund id) and unique (`tenant_id`, `provider`, `provider_ref`). Lock the payment row and check the sum of refunds in the same transaction. Add a test that stops the worker between the Stripe call and the save.

#### S-16. An offline payment can claim a card and another customer

- **Where:** `01-mvp.graphql:1049-1055` (`PaymentMethod` includes `CARD` and `WALLET`), `:1090-1102` (`OfflinePaymentInput.method: PaymentMethod!`, a separate `customerId`), `api/openapi.yaml` (`method: type: string`).
- **Scenario:** a Specialist records a `CARD` payment that never went through Stripe. A later refund is sent to Stripe for a charge that does not exist. A `customerId` that differs from the invoice's customer moves any overpayment credit to that customer, who can then ask for a refund.
- **Change:** add `enum OfflinePaymentMethod { CASH CHECK BANK }` in GraphQL and an `enum` in OpenAPI. Add the rule "every allocated invoice and the order belong to `customerId`". Refuse a `receivedOn` in the future.

#### S-17. Signs of quantities and prices are not limited in the schemas or the database

- **Where:** `api/openapi.yaml` (`Money.amount` `^-?\d+$`, `quantity` `^-?\d+(\.\d+)?$`), `data-model/06-orders-and-scheduling.md:62, :125`, `07-finance.md:49` (no check on `quantity`, `unit_price`, `discount`). The text in `mvp/backend.md:306` asks for positive quantities.
- **Scenario:** a negative line cancels other lines while the total stays positive and passes `total_not_positive`. Only the command code protects this, and the REST contract shows negative values as valid.
- **Change:** in OpenAPI, use non-negative patterns and a length limit. In the database, add `quantity > 0`, `unit_price >= 0` and `discount between 0 and quantity * unit_price` on quote, order and invoice lines, with a named exception for deposit lines. Add `total >= 0` on invoice and quote.

#### S-18. Changing the email needs no confirmation before v1.0

- **Where:** `api/graphql/account.graphql:105-107` (`passwordChange(current: String, …)`, `emailChange(newEmail)`), `mvp/backend.md:139` ("The old address is told"), `v1.0/backend.md:371` (the list of operations that need a fresh confirmation).
- **Scenario:** a stolen session calls `emailChange`, then "forgot password" on the new address, and owns the login. The old address gets a notice without an undo link. In v1.0, `paymentRefund`, `creditNoteIssue`, `webhookEndpointSave`, `biCredentialCreate`, `reportExportCsv`, `invoiceSend(email:)` and the SSO operations are missing from the list.
- **Change:** from the MVP on, `emailChange` needs the current password, and `current` is required when the login has a password. The email to the old address carries a 7-day link that reverts the change and ends all sessions. Add the listed operations to the v1.0 list. Mark them in the schema with a directive, so a test can find them.

#### S-19. Anyone can use up a company's AI budget through the widget

- **Where:** `multi-tenancy.md` § "Finding the company" (the chat is shown only on allowed websites), `pilot/backend.md:36, :185, :204` (30 sessions per IP per hour, 10 messages per minute, $1 a day per company).
- **Scenario:** `frame-ancestors` limits framing, not calls to the REST paths. A few machines spend the daily budget in minutes, and the AI stays off for that company until midnight, every day.
- **Change:** state that the widget key is public and is no access control. Add limits per company per hour and per visitor. Ask for a challenge (CAPTCHA or proof of work) above a threshold. Tell the owner about a spike.

#### S-20. A backup restore brings back anonymised customers

- **Where:** `milestones/v1.0/backend.md:453-463` (after a restore, only the ids of deleted companies are replayed).
- **Scenario:** a restore from up to 30 days back brings back people who asked to be erased.
- **Change:** write anonymised `(tenant_id, customer_id)` pairs to the same file outside the database. Anonymise them again before the application answers. Extend test 4 of V1-B6.

#### S-21. The client IP is unclear behind CloudFront

- **Where:** `mvp/backend.md:135` ("The IP comes from the load balancer"), `architecture.md` § Online (CloudFront and WAF in front from v1.0).
- **Scenario:** behind CloudFront the load balancer sees the edge address. Every IP limit (50 sign-ins, 20 sign-ups, 30 chat sessions) then trips for many people at once. Reading `X-Forwarded-For` to fix it makes the limits easy to fake.
- **Change:** define the trusted chain. Use `CloudFront-Viewer-Address` only when the request carries a secret header that CloudFront sets, and allow only the CloudFront address list in the security group of the load balancer. Add a test. The code has the same gap today (C-12).

#### S-22. BI credentials give database access with no defined scope

- **Where:** `api/graphql/staff/05-analytics.graphql:238-262` (`NewBiCredential { host, database, password }`), `data-model/14-analytics-and-forecasts.md:169-181` (no expiry, scope or address list).
- **Scenario:** the spec does not say which data the BI database holds, how rows of other companies are kept out, or whether contacts are included. A long-lived password that any Admin can create works as an unaudited `tenant.export`.
- **Change:** before this ships, define one view schema per company without contacts or free text, a database role bound to the company by RLS, an expiry of at most 90 days, an optional address list, and audit log entries.

### Low

| ID | Finding | Where | Change |
|---|---|---|---|
| S-23 | A person can approve their own workflow version, knowledge document, purchase order and expense. Quotes forbid it (`own_quote`) | `v1.0/backend.md:147, :188, :570`, `state-machines.md`, `permissions.md` (`finance.manage` and `finance.approve` for Finance) | One rule in `state-machines.md` § Execution rules: the approver is never the author |
| S-24 | The reserved slugs miss names with a protocol meaning: `autodiscover`, `autoconfig`, `mta-sts`, `wpad`, `login`, `sso`, `id`, `cdn`, `assets`, `billing`, `security`, `docs` | `mvp/backend.md:160` | Extend the list. Screen slugs for look-alikes of brands |
| S-25 | No rule says where the host of links in emails comes from | `mvp/backend.md:144-150` | "Absolute addresses come from a setting and the slug, never from the `Host` header." The code already does this |
| S-26 | No rule for how AI text is shown. A link or image in AI text can send data to an outside address | `multi-tenancy.md` § AI, `pilot/backend.md:162` | AI text is plain text. No remote images. Links only to our hosts and the company's host. Add an attack conversation |
| S-27 | The fallback model is not bound to the list of approved models | `pilot/backend.md:195-196` | `AI_FALLBACK_MODEL` also comes from `approvedModels`, with the same OpenRouter settings |
| S-28 | "End sessions for this tenant" conflicts with global staff sessions (`user_session.tenant_id` is null for staff) | `state-machines.md:269-270`, `02-identity-and-access.md:136` | Access ends at the next request. Live subscriptions of the membership close |
| S-29 | Live subscriptions are checked only when they start | `multi-tenancy.md` § "Outside the database" | Close streams on sign-out, membership change, end of support access and company status change, or check again every 60 seconds |
| S-30 | Operator ids are free text in some tables and `app_user` rows in others | `02-identity-and-access.md:134, :291, :341` | `operator_id uuid` that references `app_user`. The database refuses a membership for an operator |
| S-31 | Reinviting a removed owner may restore owner rights | `state-machines.md:271`, `mvp/backend.md:195, :212` | Reinviting sets `is_owner` to false and needs a role. Only an owner can reinvite as owner |
| S-32 | Customer portal sessions last 90 days with no idle limit, survive anonymise and merge, and have no send limit for magic links | `pilot/backend.md:494` | 30-day idle limit. End sessions on anonymise, merge and disable. Same send limit as staff |
| S-33 | `email_domain` is unique on the platform before it is verified, so a company can block a domain of another | `01-tenants-and-billing.md:148` | Unique only when verified |
| S-34 | One operator can start the deletion of a suspended company. Nobody is named for `legal_hold` | `state-machines.md:198`, `v1.0/backend.md:490, :513` | A `close` right with a second operator, as for emergency access |
| S-35 | No baseline for browser headers and cookies. The CSP covers scripts only. Company subdomains are siblings of `app.` | `mvp/backend.md:137`, `mvp/integration.md:132` | `__Host-` session cookie, `frame-ancestors 'none'` except the widget, HSTS with subdomains, `Origin` check on every POST surface |
| S-36 | 5 wrong passwords lock an email for 15 minutes for everyone, so anyone can lock out a known owner. No check against leaked passwords | `mvp/backend.md:133` | Count per email and IP, with a higher limit per email only. Check new passwords against a list of leaked passwords |
| S-37 | No retention for `message`, `conversation`, `ai_tool_call.arguments`, `audit_log`, `state_transition`, `position_ping` | data model | Name a period for each table |
| S-38 | Raw incoming emails sit in S3 before a company is known. The spec does not say under which prefix, so the deletion list of V1-B6 may miss them | `tech-stack.md:32` | Move them under the company prefix after matching, and delete unmatched mail after 30 days |
| S-39 | Hosting is `us-east-1` and Bedrock uses a `us.` profile. `tenant_placement.region` is unused. No statement for companies outside the USA | `mvp/integration.md:135` | Add a page about data location and sub-processors |
| S-40 | `LINK_SIGNING_KEY`, `WIDGET_TOKEN_KEY`, provider keys and database passwords have no key id and no rotation plan before v1.0 | `pilot/backend.md:60, :272` | Key ids and a rotation procedure. Secrets come from Secrets Manager into ECS, never through CDK context |
| S-41 | Employee positions are kept forever, the time comes from the client, and a call has no size limit. Positions are personal data | `data-model/10-logistics.md:40-51`, `04-field-and-voice.graphql:66-70, :93` | Delete after 30 days. Accept only during the employee's own visit. At most 500 positions a call |
| S-42 | `TimeOff.kind` (`sick`) is visible with `schedule.read`. This is health data under GDPR article 9 | `01-mvp.graphql:891-901, :954` | Show `kind` only with `shift.manage`. Others see "absent" |
| S-43 | The workflow hook key is in the URL path and ends up in access logs | `openapi.yaml:457-485` | Accept it in a header. State at least 256 bits |
| S-44 | A Specialist can write off stock with `adjustment` or `defect` in any warehouse. "Own" is not defined for warehouses | `06-stock-and-production.graphql:46-53, :118` | `adjustment` and `defect` need `stock.manage`. "Own" is the employee's vehicle |
| S-45 | Some lists have no paging and no limit on the period: `slots`, `timeOff`, `shifts`, `occupancy`, `resourceSlots`, public portal `slots` | `01-mvp.graphql:953-954`, `02-pilot.graphql:804`, `portal.graphql:389` | At most 62 days, else `VALIDATION` |
| S-46 | REST and GraphQL disagree: REST `QuoteInput` has no `location_id`; REST offline payment has one `invoice_id`; `purchase_order.confirm_token_hash` implies a supplier link that no API has; SCIM paths lack `Idempotency-Key` | `openapi.yaml:2318`, `data-model/08-inventory-and-procurement.md:149` | Make them match, or remove the unused column |

Two smaller contradictions: `permissions.md` gives Specialist (own) `customerMerge` and `customerImport`, but PILOT-B9 forbids merge in the own range; `data-model.md:409` reads reports from a replica, but V1-B10 reads the main database.

## Code

### Critical

#### C-01. `next` 16.2.10 has critical advisories

- **Where:** `package.json:43` (`"next": "16.2.10"`).
- **What:** `npm audit --omit=dev` reports 17 packages: 2 critical, 9 high, 6 moderate. `next` up to 16.4.4 has advisories for code execution and SSRF in the image optimizer, cache confusion and denial of service. The bundled `postcss` and `sharp` are also flagged. The fix is `16.5.3`, not a major version.
- **Scenario:** a request without sign-in to `/_next/image` reaches the optimizer, which is on by default although no page uses `next/image`.
- **Fix:** upgrade `next` and `eslint-config-next` to `16.5.3` in their own commit. Until then, set `images: { unoptimized: true }` in `next.config.ts`.

### High

#### C-02. Open redirect after sign-in

- **Where:** `src/platform/pages/return-to.ts:8-15`, used by `nextOf` and the sign-in and sign-up pages.
- **What:** the check runs on the raw value, but the function returns the normalised path. `new URL("/.//evil.com", base).pathname` is `//evil.com`, which a browser reads as another host. Reproduced:

  ```text
  /.//evil.com          -> //evil.com    -> https://evil.com/
  /a/..//evil.com/x?y=1 -> //evil.com/x  -> https://evil.com/x?y=1
  /%2e//evil.com        -> //evil.com    -> https://evil.com/
  ```

- **Scenario:** a phishing link `https://app.<platform>/account/sign-in?next=/.//evil.com`. The person signs in on the real site and lands on a copy that asks for the password again.
- **Fix:** check the result as well as the input:

  ```ts
  const path = `${url.pathname}${url.search}${url.hash}`;
  if (path.startsWith("//") || url.pathname.includes("\\")) return null;
  return path;
  ```

  Add the three values above to `return-to.test.ts`.

### Medium

#### C-03. Parallel requests get around the sign-in limit

- **Where:** `src/modules/identity/sign-in.ts:145-163`.
- **What:** the code reads the count, checks the password with Argon2 outside the transaction, and counts a failure in a second transaction. Requests that run at the same time all pass the first read.
- **Scenario:** 200 guesses for one email sent at once are all checked before one is counted.
- **Fix:** count the attempt first, check the limit on the new count, and reset it after a correct password.

#### C-04. `history` does not check that the person may read the record

- **Where:** `src/platform/transitions/history.ts:44-59`.
- **What:** with the range "all", any `subject.type` is accepted. There is no read permission of the type and no location check. This is S-01 in code.
- **Scenario:** HR reads the history of orders and invoices. Operations reads the history of memberships without `member.read`. A member limited to one location reads records of others.
- **Fix:** map each subject type to its read permission and range, as `src/modules/files/subjects.ts` does. Refuse types that are not in the map.

#### C-05. The confirmation link does not prove who chose the password

- **Where:** `src/modules/identity/sign-in.ts:104-119` (a sign-up with a known, unverified email replaces the password), and `verifyEmail`, which confirms the email and signs in.
- **Scenario:** after the person signs up, an attacker signs up again with the same email and their own password. The person gets a new "Confirm your email" and clicks it. The login is now confirmed with the attacker's password, and the attacker signs in as the future owner of the company. This needs the person's click, but the email looks normal.
- **Fix (larger):** keep the Argon2 hash of a pending sign-up in the `account_message` payload. `verifyEmail` sets the password from the clicked link. A simpler, weaker fix: `verifyEmail` refuses when the password changed after the link was made.

#### C-06. A Specialist can read any customer by qualifying a lead

- **Where:** `src/modules/crm/commands.ts:209-213` (`customerForLead` links the customer with the same phone or email without a range check), `src/modules/crm/queries.ts` (`Lead.customer` is returned without a range check).
- **Scenario:** a Specialist creates a lead with the phone of customer X and qualifies it. `lead { customer { contacts addresses balance } }` then returns X, while `customer(id: X)` returns null.
- **Fix:** match only customers in the caller's `customer.read` range. Return null for `Lead.customer` outside the range.

#### C-07. Allocations of a payment show invoices outside the range, and `attachmentAdd` takes any file

- **Where:** `src/modules/finance/queries.ts` (the invoices and payments of allocations are read by id without a range), `src/modules/files/commands.ts` (`addAttachment` accepts any file id of the company).
- **Scenario:** a Specialist reads `invoice(I1) { payments { allocations { invoice { customer lines pdf { downloadUrl } } } } }` and gets invoice I2 of another customer with a working PDF link. A member who knows a file id attaches it to their own lead and gets a new download link.
- **Fix:** filter the neighbour ids with `invoicesInRange` and `paymentsInRange`. Accept only a pending file uploaded by the caller, or a file that has an attachment in the caller's range.

#### C-08. An Admin limited to some locations can remove the limit

- **Where:** `src/modules/team/commands.ts:37-43` (`checkedLocations`). An empty list means "every location". The caller's own locations are never compared.
- **Scenario:** an Admin limited to location A calls `memberRoleSet` for themselves with `locationIds: []` and gets every location.
- **Fix:** if the caller has a location limit, refuse an empty list and any location outside their own.

#### C-09. Upload size is not enforced, and the whole file is read into memory

- **Where:** `src/platform/files/s3.ts:44-53` (only `content-type` is signed), `s3.ts` `read` (`transformToByteArray`), `src/modules/files/commands.ts:78-87` (inside a transaction with a row lock).
- **What:** `FILE_MAX_BYTES` is 25 MB, but the link accepts up to 5 GB. The link works for 15 minutes and for more than one upload, so the file can be replaced after the server checked it.
- **Scenario:** a member declares 1 KB, uploads 4 GB and calls `attachmentAdd`. The process tries to hold 4 GB and stops, for all companies on that container.
- **Fix:** sign `content-length`. Call `HeadObject` and compare the size before reading. Read only the first bytes for the type check. Later: copy the checked file to a final key.

#### C-10. Email to any address without a limit

- **Where:** `src/modules/identity/account.ts:105-106` (`emailChange` to a known address queues `already-registered`), `sign-in.ts:105-106` (the same for sign-up), `src/modules/identity/messages.ts:48-53` (the per-address limit counts only templates with a link).
- **Scenario:** a signed-in login calls `emailChange(newEmail: "victim@example.com")` in a loop. Each call sends an email from our domain. This floods the person and hurts our standing with SES.
- **Fix:** count `already-registered` in the per-address limit. Add a per-login limit on `emailChange`.

#### C-11. Email addresses go into error reports and `last_error`

- **Where:** `src/platform/email/index.ts:34-37` (`EmailNotSentError` puts `to` in the message), `src/platform/events/postgres.ts:55-62` (the message goes to `outbox_event.last_error` and to `errorReporter`), `src/modules/identity/send-messages.ts:92-99`. The contract in `src/platform/error-reporter/index.ts:4` says reports never contain personal data. Provider errors often repeat the address too.
- **Fix:** a fixed message without the address. In `toReport`, keep only `name` and `code` of causes.

#### C-12. The client IP is the last `X-Forwarded-For` entry

- **Where:** `src/platform/auth/request.ts:9-12`, used by the sign-in and sign-up limits.
- **What:** this is right only behind exactly one trusted proxy. Without a proxy, the client sets the header and gets around the limits. Without the header, `ip` is null and the sign-up IP limit is skipped. With CloudFront, all people share one address.
- **Fix:** a named setting for the number of trusted proxies. A missing IP counts under one shared key instead of skipping the limit.

#### C-13. No security headers

- **Where:** `next.config.ts:5-10` (headers only for `/work-sw.js`).
- **What:** no CSP, no `frame-ancestors`, no HSTS, no `X-Content-Type-Options`, no `Referrer-Policy`. `X-Powered-By: Next.js` is sent.
- **Scenario:** another site frames an invoice page and tricks a staff member into pressing "Void".
- **Fix:** `poweredByHeader: false` and a `headers()` entry for `/:path*`. `img-src` and `connect-src` must allow the file store, because uploads and previews go there directly. A CSP nonce for scripts is a larger change.

#### C-14. Runtime dependencies with high advisories, and ranges instead of exact versions

- **Where:** `package.json` (`zod ^4.4.3`, `prisma ^7.8.0` and 47 other `^` ranges), `.nvmrc` (`26`).
- **What:** `zod` below 4.6.6 can exhaust memory on large inputs, and every command input goes through zod. `prisma` pulls in `effect`, `deepmerge-ts`, `fast-uri` and `mysql2`, which have high advisories; `prisma` is in `dependencies`, so it ships in the image. The ranges break the rule "every outside file has an exact version".
- **Fix:** upgrade `zod` and `prisma`, each in its own commit. Write exact versions and add `save-exact=true` to `.npmrc`. Put a full Node.js version in `.nvmrc`.

### Low

| ID | Finding | Where | Fix |
|---|---|---|---|
| C-15 | `appointmentHold` does not check the range of `orderId`, `addressId` and `followUpOfId`. `invoiceSave` does not check the order. `timeOffSave` and `timeOffDelete` ignore the employee's range | `src/modules/schedule/commands.ts`, `src/modules/finance/commands.ts` | Check each id with the range filter of its type |
| C-16 | `scheduleChanged` keeps the access it had at the start. A removed member keeps getting visit data until they reconnect | `src/modules/schedule/live.ts:33-45` | Check the session and membership again for each message or every 60 seconds |
| C-17 | `emailChange` needs no password (S-18) | `src/modules/identity/account.ts:98` | Require `current`, as `passwordChange` does |
| C-18 | `passwordChange` has no limit on wrong current passwords | `src/modules/identity/account.ts:81` | `countAttempt` per login |
| C-19 | `workspaceCreate` has no limit, and `SIGN_UP_CODE` is compared with `!==` | `src/modules/company/workspace.ts:82-84` | `countAttempt` per login and `timingSafeEqual` |
| C-20 | `forgotPassword` and `resendVerification` have no IP limit | `src/modules/identity/sign-in.ts:209-225` | Count per IP too |
| C-21 | The session cookie has no `__Host-` prefix | `src/platform/auth/routes.ts:39` | Rename to `__Host-session`, and update the spec with it |
| C-22 | `EMAIL_ADAPTER=fake` and `FILES_ADAPTER=fake` are accepted in production. `APP_URL` may be `http` | `src/platform/config/index.ts` | Refuse fakes and `http` when `NODE_ENV` is `production` |
| C-23 | The login `prorab_app` can switch to `app_system` from inside `withTenant`. Only injected SQL could use it (S-05) | `withTenant`, `docker/postgres/init.sql` | Keep `$queryRawUnsafe` to fixed maps: `transitions/index.ts`, `history.ts`, `cleaning.ts`. Add a lint rule |
| C-24 | The local stack listens on all interfaces: Postgres with a known password, and Mailpit with every reset link | `compose.yaml` | Bind ports to `127.0.0.1` |
| C-25 | The CI workflow has no `permissions:` block, and actions are pinned by tag | `.github/workflows/ci.yml` | `permissions: { contents: read }`. Pin actions by commit SHA |
| C-26 | The worker logs raw `error.message` | `src/worker.ts:89`, `src/platform/transitions/timers.ts:73` | Log `name` and `code`. Send the full error to `errorReporter()` |
| C-27 | Company status is never checked, so `read_only` and `suspended` allow every change | `src/modules/team/access.ts` | Planned for v1.0. No change now |
| C-28 | GraphQL has no depth or cost limit | `src/platform/graphql/endpoints.ts:24` | Not needed while production runs only stored operations. Needed with API keys (V1-B4) |

## Strengths

- **Isolation.** RLS is `ENABLE` and `FORCE` on every company table, with the policy in `USING` and `WITH CHECK`. Foreign keys include `tenant_id`. The application login is `NOINHERIT` and does not own the tables. `withTenant` checks the UUID and refuses mixed companies. `app_system` cannot read company tables.
- **Finding the company.** The company comes from the URL and is checked against membership on every request. Unknown and forbidden give the same `NOT_FOUND`.
- **Sign-in.** Argon2id with a dummy check, so timing does not show whether an email exists. 256-bit tokens, stored only as SHA-256, single use, with expiry. Answers do not show whether an email exists. Sessions end after 12 hours idle and 30 days at most. A reset ends all sessions.
- **Cross-site requests.** `/auth/*` checks `Origin`. GraphQL mutations need an `Idempotency-Key` header, which forces a preflight. The cookie is `HttpOnly`, `Secure`, `SameSite=Lax`.
- **GraphQL.** Production runs only stored operations. GraphiQL is off. Errors are masked with a request id. Pages hold at most 100 nodes.
- **SQL.** Raw SQL uses tagged templates. The `Unsafe` calls take names only from fixed maps.
- **Files and email.** File keys are made by the server under the company id. Downloads are 5-minute links with `Content-Disposition: attachment`. Emails are plain text, and their links come from `APP_URL`, not the `Host` header.
- **Mocks.** `/mock/*` works only with `MOCK_API=1` outside production.
- **Secrets.** No secret was ever committed. Only documented local values are in the repository.
- **The specification.** Payments succeed only through the provider webhook. The model never chooses the company or customer and has no booking tool. Outbound calls go through one module that refuses private addresses and redirects. Webhooks follow Standard Webhooks. Support access needs the company's approval and two operators in an emergency. CSV export escapes formulas.

## To-do

### Code fixes that are small and local

Each item is one pull request or less. The order is by risk.

- [x] **C-01** Upgrade `next` and `eslint-config-next` to `16.5.3`, in their own commit. Run the complete check and the end-to-end tests.
- [x] **C-01** Until the upgrade ships, set `images: { unoptimized: true }` in `next.config.ts`.
- [x] **C-02** In `src/platform/pages/return-to.ts`, refuse a result that starts with `//`. Add the three values to `return-to.test.ts`.
- [x] **C-03** In `signIn`, count the attempt before the password check, and check the limit on the new count.
- [x] **C-08** In `checkedLocations`, refuse an empty list and foreign locations when the caller has a location limit.
- [x] **C-04** In `history.ts`, map each subject type to its read permission and range, as `files/subjects.ts` does. Refuse unknown types.
- [x] **C-06** In `customerForLead` and `Lead.customer`, use the caller's `customer.read` range.
- [x] **C-07** Filter allocation neighbours with `invoicesInRange` and `paymentsInRange`. In `addAttachment`, accept only the caller's pending file or a file already attached in range.
- [x] **C-09** Sign `content-length` in `s3.ts` `uploadLink`. Compare the size with `HeadObject` before reading. Read only the first bytes for the type check.
- [x] **C-10** Count `already-registered` in the per-address limit of `queueMessage`. Limit `emailChange` per login.
- [x] **C-11** Remove the address from `EmailNotSentError`. Keep only `name` and `code` of causes in `toReport`.
- [x] **C-13** Add `poweredByHeader: false` and security headers for `/:path*` in `next.config.ts`.
- [x] **C-14** Upgrade `zod` to 4.6.6 or later and `prisma` to its fixed release, each in its own commit.
- [x] **C-14** Write exact versions in `package.json`. Add `save-exact=true` to `.npmrc`. Put a full version in `.nvmrc`.
- [x] **C-15** Check the range of each id in `appointmentHold`, `invoiceSave`, `timeOffSave` and `timeOffDelete`.
- [x] **C-18, C-19, C-20** Add `countAttempt` to `passwordChange`, `workspaceCreate`, `forgotPassword` and `resendVerification`. Compare `SIGN_UP_CODE` with `timingSafeEqual`.
- [x] **C-22** Refuse fake adapters and an `http` `APP_URL` in production.
- [x] **C-24** Bind the ports in `compose.yaml` to `127.0.0.1`.
- [x] **C-25** Add `permissions: { contents: read }` to the CI workflow. Pin actions by commit SHA.
- [x] **C-26** Log `name` and `code` in the worker, not the raw message.

### Code fixes that need a decision first

These change a decided rule or the API documents. Ask the owner before the change.

- [x] **C-05** Bind the password to the confirmation link. This changes how a pending sign-up is stored.
- [x] **C-12** Trusted proxies for the client IP. This needs the decision of S-21.
- [x] **C-17** Require the password for `emailChange`. This changes `account.graphql` (S-18).
- [x] **C-21** Rename the cookie to `__Host-session`. This changes MVP-B3.
- [x] **S-36** Count wrong passwords per email and IP. This changes the limit of MVP-B3.

### Specification changes

- [x] **S-01** Add the subject rule to `api/README.md` and a test to MVP-B4.
- [x] **S-02** Define the link token with expiry, `link_version` and `key_id` in PILOT-B4.
- [x] **S-03** Unverified contacts never write to an existing customer. Consent only for proven numbers.
- [x] **S-04** Write the SSO identity, domain and role rules into `08-enterprise.graphql` and the data model.
- [x] **S-05** Separate database logins per process in `multi-tenancy.md`.
- [x] **S-06** Price limits for orders and invoices.
- [x] **S-07** Range, current rights and expiry of API keys. Extend the forbidden list.
- [x] **S-08, S-09, S-10** Secrets out of idempotency answers, a table list for `app_support`, a correct check on support access.
- [x] **S-11 to S-22** One change per finding, as written above.
- [x] **S-23 to S-46** Low findings, as written in the table.

### Still open

Branch `fix/security-review` does the items above. These parts remain:

- [x] **C-09** A checked file can be replaced by a file of the same size while its upload link works, for up to 15 minutes. Copy the checked file to a final key on attach. Fixed for issue #55: `attachmentAdd` checks a copy at `<company>/checked/<file>` and deletes the upload key.
- [x] **C-08** An Admin limited to some locations can still change members of other locations. Fixed for issue #56: `memberFor` answers `NOT_FOUND` for a member whose locations are not all among the caller's own.
- [x] **C-13** `script-src` keeps `'unsafe-inline'`. Add a nonce from `src/proxy.ts`. Fixed for issue #57 by #348: `src/proxy.ts` gives every page but `/frame` a policy with a new nonce and `'strict-dynamic'`, and every page renders on request, as the owner accepted. `e2e/security.spec.ts` checks that an injected inline handler does not run.
- [x] **C-13** The headers allow framing nowhere. The chat widget of the pilot needs its own `frame-ancestors` rule. Fixed for issue #58 by #76: `/frame` sends its own policy, whose `frame-ancestors` name the websites of the widget's key.
- [x] **C-13** `next build` writes the file store address into the CSP. A build without the `FILES_*` settings blocks uploads. Fixed for issue #59: the pages of a company get their CSP from `src/proxy.ts` with the settings of the running server.
- [ ] **C-14** `package.json` overrides `effect` for `@prisma/config`, because no stable Prisma has the fixed version. Remove the override when Prisma ships it. Still waiting on 2026-12-20: 7.10.1 is the latest stable Prisma, and its `@prisma/config` asks for `effect` 3.20.0. Issue #60.
- [x] **C-14** Development packages still have 13 advisories: `brace-expansion`, `browserslist`, `js-yaml`, `minimatch`, `semver`. Fixed for issue #61: each updated in the lock file, and `minimatch` 11.0.18 is an override for `graphql-config` 6.0.0, whose latest version still asks for 10. `npm audit` reports none.
- [ ] **C-14** Remove the override of `minimatch` for `graphql-config` when a version of it accepts a fixed `minimatch`. Still waiting on 2026-12-20: `graphql-config` 6.0.0 is the latest, and it asks for `minimatch` ^10. Issue #349.
- [x] **S-17** The new checks on lines and totals fail on a database that already holds lines that break them. Check existing data before the migration runs online. Done: the migration ran online on 2026-12-18 without a failing row (issue #62).
- [x] `attachmentAdd` answers `NOT_FOUND` for a file outside the range. The range rule in `api/README.md` asks for `VALIDATION invalid`. Fixed for issue #63 by #88.
- [x] `docs/tools/src` was further behind the published documents. The generators were removed (#64); the published files are the source.
- [x] `next dev` and `next build` of version 16.5 rewrite the Next.js block of `AGENTS.md`. Decided by the owner on 2026-12-19 (#65): `experimental.agentUpgrade: false` turns off the block of upgrade reminders. `agentRules` stays on, because turning it off deletes the Next.js block, and `git checkout -- AGENTS.md` before a commit keeps the file as committed.
