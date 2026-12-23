# Identity and access

[Data model](../data-model.md), section 2. Common columns are listed in the [conventions](../data-model.md#conventions) and not repeated here.

## app_user

A staff member's login, shared by all their companies. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `email` | text | no | — | Lower case |
| `full_name` | text | no | — | — |
| `phone` | text | yes | — | E.164 |
| `email_verified_at` | timestamptz | yes | — | — |
| `mfa_enrolled_at` | timestamptz | yes | — | — |
| `disabled_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`email`).

**Added in PILOT-B11.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `is_demo` | boolean | no | `false` | A login of the demo. It has no password and is a member only of the demo company |

**Added in V1-B7.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `is_operator` | boolean | no | `false` | Set from the setting `OPERATORS`. The database refuses a membership for an operator, and an operator flag for a member |

## auth_identity

A way to sign in. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `user_id` | uuid | no | — | → [`app_user`](02-identity-and-access.md#app_user) |
| `provider` | text | no | — | One of `password`, `google`, `microsoft`, `oidc`, `saml` |
| `subject` | text | no | — | User id at the provider; the user's own id for a password |
| `secret_hash` | text | yes | — | Argon2id, password only |
| `last_used_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`provider`, `subject`); index (`user_id`).

**Added with single sign-on.** An identity of `oidc` or `saml` belongs to one company and one issuer. It is never matched to a login by email.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `tenant_id` | uuid | yes | — | → [`tenant`](01-tenants-and-billing.md#tenant). Set only for `oidc` and `saml` |
| `issuer` | text | yes | — | Issuer of the identity provider. Set only for `oidc` and `saml` |

Rules: unique across the platform (`tenant_id`, `issuer`, `subject`) where `provider in ('oidc','saml')`; the unique rule on (`provider`, `subject`) counts only for the other providers; check `(provider in ('oidc','saml')) = (tenant_id is not null and issuer is not null)`.

## auth_factor

Second factors and passkeys of a staff login. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `user_id` | uuid | no | — | → [`app_user`](02-identity-and-access.md#app_user) |
| `kind` | text | no | — | One of `totp`, `passkey`, `recovery_code` |
| `name` | text | yes | — | — |
| `secret_ciphertext` | bytea | yes | — | TOTP secret, encrypted with KMS |
| `credential_id` | bytea | yes | — | Passkey |
| `public_key` | bytea | yes | — | Passkey |
| `sign_count` | bigint | no | `0` | — |
| `code_hash` | text | yes | — | Recovery code |
| `confirmed_at` | timestamptz | yes | — | Null until the first code is checked |
| `used_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`credential_id`); index (`user_id`, `kind`); check `case kind when 'totp' then secret_ciphertext is not null when 'passkey' then credential_id is not null and public_key is not null else code_hash is not null end`.

## auth_challenge

Short-lived step of a sign-in. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `token_hash` | text | no | — | — |
| `kind` | text | no | — | One of `mfa`, `oauth`, `passkey`, `confirm` |
| `user_id` | uuid | yes | — | → [`app_user`](02-identity-and-access.md#app_user) |
| `tenant_id` | uuid | yes | — | → [`tenant`](01-tenants-and-billing.md#tenant). Set for a customer portal |
| `payload` | jsonb | no | — | OAuth state, passkey challenge, return address |
| `attempts` | integer | no | `0` | — |
| `expires_at` | timestamptz | no | — | — |
| `used_at` | timestamptz | yes | — | — |
| `email` | text | yes | — | The address of a customer's sign-in, before the login exists (PILOT-B7). Set for `customer_account` |
| `code_hash` | text | yes | — | The hash of the code of a customer's sign-in. The link and the code are one row, so using one ends the other |
| `browser_hash` | text | yes | — | The hash of the cookie of the browser that asked for a customer's sign-in. The code works only with it |

Rules: unique across the platform (`token_hash`); index (`expires_at`). A row of `customer_account` has `tenant_id` and `email`.

## terms_acceptance

Proof of accepted legal documents. Global, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `user_id` | uuid | no | — | → [`app_user`](02-identity-and-access.md#app_user) |
| `tenant_id` | uuid | yes | — | → [`tenant`](01-tenants-and-billing.md#tenant). Set when accepted for a company |
| `document` | text | no | — | One of `terms`, `privacy`, `dpa` |
| `document_version` | text | no | — | — |
| `ip` | inet | yes | — | — |

Rules: unique across the platform (`user_id`, `tenant_id`, `document`, `document_version`).

## account_message

Email sent to a login, outside any company. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `email` | text | no | — | — |
| `template` | text | no | — | — |
| `locale` | text | no | — | — |
| `payload` | jsonb | no | `'{}'` | — |
| `dedup_key` | text | no | — | — |
| `provider_ref` | text | yes | — | — |
| `sent_at` | timestamptz | yes | — | — |
| `failed_at` | timestamptz | yes | — | — |
| `error` | text | yes | — | — |

Rules: unique across the platform (`dedup_key`); index (`email`, `created_at`).

**Added in MVP-B3.** The worker sends the emails with the repeats of MVP-B5, as it does events.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `user_id` | uuid | yes | — | → [`app_user`](02-identity-and-access.md#app_user) |
| `attempts` | integer | no | `0` | Failed attempts to send |
| `next_attempt_at` | timestamptz | yes | — | When to try again after a failure. Null for a new email |

## auth_token

One-time tokens: reset, verification, magic link. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `token_hash` | text | no | — | — |
| `purpose` | text | no | — | One of `verify_email`, `reset_password`, `magic_link`, `invitation`, `verify_contact` |
| `subject_type` | text | no | — | One of `app_user`, `customer_account`, `membership`, `customer` |
| `subject_id` | uuid | no | — | — |
| `tenant_id` | uuid | yes | — | → [`tenant`](01-tenants-and-billing.md#tenant). Null for staff tokens |
| `attempts` | integer | no | `0` | — |
| `expires_at` | timestamptz | no | — | — |
| `used_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`token_hash`); index (`expires_at`).

## user_session

Signed-in device of a staff member or customer. Global.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `token_hash` | text | no | — | — |
| `subject_type` | text | no | — | One of `app_user`, `customer_account`, `operator`. An operator is an `app_user` signed in to the console |
| `subject_id` | uuid | no | — | — |
| `tenant_id` | uuid | yes | — | → [`tenant`](01-tenants-and-billing.md#tenant). Null for staff |
| `device_name` | text | yes | — | — |
| `ip` | inet | yes | — | — |
| `last_seen_at` | timestamptz | no | — | — |
| `expires_at` | timestamptz | no | — | — |
| `ended_at` | timestamptz | yes | — | — |

Rules: unique across the platform (`token_hash`); index (`subject_type`, `subject_id`).

**Added in V1-B5.** A session of support names its grant from V1-B7 on.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `support_grant_id` | uuid | yes | — | → [`support_access_grant`](02-identity-and-access.md#support_access_grant). No foreign key, because the session is global |
| `mfa_at` | timestamptz | yes | — | Second factor passed |
| `confirmed_at` | timestamptz | yes | — | Last time the person confirmed their identity again |

## membership

A user's place in one tenant. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `user_id` | uuid | yes | — | → [`app_user`](02-identity-and-access.md#app_user). Null until the invitation is accepted |
| `email` | text | no | — | Invited address |
| `role_id` | uuid | no | — | → [`role`](02-identity-and-access.md#role) |
| `status` | text | no | `'invited'` | State of the [workflow](../state-machines.md#membership): `invited`, `active`, `removed`, `suspended` |
| `is_owner` | boolean | no | `false` | — |
| `all_locations` | boolean | no | `true` | — |
| `last_seen_at` | timestamptz | yes | — | — |

Rules: unique (`tenant_id`, `email`); unique (`tenant_id`, `user_id`) where `user_id is not null`; index (`tenant_id`, `user_id`).

**Added when needed.**

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `external_id` | text | yes | — | Id in the company directory |

## membership_location

Optional limit to some locations. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `membership_id` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership) |
| `location_id` | uuid | no | — | → [`location`](03-organisation-and-hr.md#location) |

Rules: unique (`tenant_id`, `membership_id`, `location_id`).

## role

System or tenant-defined role. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `key` | text | no | — | — |
| `name` | text | no | — | — |
| `is_system` | boolean | no | `false` | — |

Rules: unique (`tenant_id`, `key`).

**Added when needed.** Tenants create their own roles.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `description` | text | yes | — | — |

## role_permission

Permissions of a role. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `role_id` | uuid | no | — | → [`role`](02-identity-and-access.md#role) |
| `permission` | text | no | — | Name from permissions.md |
| `scope` | text | no | — | One of `all`, `location`, `own` |

Rules: unique (`tenant_id`, `role_id`, `permission`).

**Added when needed.** Editable for roles that are not system roles.

## sso_connection

Corporate sign-in. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `protocol` | text | no | — | One of `oidc`, `saml` |
| `issuer` | text | no | — | — |
| `client_id` | text | yes | — | — |
| `secret_ref` | text | yes | — | — |
| `metadata` | jsonb | yes | — | — |
| `email_domain` | text | yes | — | Lower case. Used for sign-in only after it is verified |
| `email_domain_verified_at` | timestamptz | yes | — | Set when the DNS record was found. Emptied when the domain changes |
| `dns_token` | text | yes | — | Value of the TXT record that proves the domain |
| `default_role_id` | uuid | no | — | → [`role`](02-identity-and-access.md#role). Never Admin, or a role with `member.manage` or `sso.manage`. Single sign-on never makes an owner |
| `enforced` | boolean | no | `false` | — |
| `scim_token_hash` | text | yes | — | — |

Rules: unique (`tenant_id`); unique across the platform (`email_domain`) where `email_domain_verified_at is not null`; check `email_domain_verified_at is null or email_domain is not null`.

## api_key

Machine access. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `name` | text | no | — | — |
| `prefix` | text | no | — | Shown in lists |
| `key_hash` | text | no | — | — |
| `permissions` | text[] | no | — | — |
| `created_by` | uuid | no | — | → [`membership`](02-identity-and-access.md#membership). The key acts with the range and the current permissions of this member |
| `expires_at` | timestamptz | no | — | At most 1 year after creation |
| `last_used_at` | timestamptz | yes | — | — |
| `revoked_at` | timestamptz | yes | — | — |
| `revoke_reason` | text | yes | — | One of `revoked`, `creator_left`, `creator_lost_permission` |

Rules: unique across the platform (`key_hash`); check `expires_at <= created_at + interval '1 year'`; check `(revoked_at is null) = (revoke_reason is null)`.

## customer_account

Client portal login. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `customer_id` | uuid | no | — | → [`customer`](04-crm.md#customer) |
| `email` | text | no | — | Lower case |
| `secret_hash` | text | yes | — | Null when only magic links are used |
| `terms_version` | text | no | — | — |
| `terms_accepted_at` | timestamptz | no | — | — |
| `email_verified_at` | timestamptz | yes | — | — |
| `disabled_at` | timestamptz | yes | — | — |
| `sessions_ended_at` | timestamptz | yes | — | Sessions that started before it are ended. Merging the customer sets it (PILOT-B7) |

Rules: unique (`tenant_id`, `email`); index (`tenant_id`, `customer_id`); `email` in lower case. A customer can have several logins. Merging a customer moves its logins to the target.

## device

Phone that receives push messages. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `membership_id` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `customer_id` | uuid | yes | — | → [`customer`](04-crm.md#customer) |
| `platform` | text | no | — | One of `ios`, `android` |
| `push_token` | text | no | — | — |
| `app_version` | text | no | — | — |
| `last_seen_at` | timestamptz | no | — | — |

Rules: unique across the platform (`push_token`); check `num_nonnulls(membership_id, customer_id) = 1`.

## support_access_grant

Time-limited access for platform support. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `requested_by` | uuid | no | — | → [`app_user`](02-identity-and-access.md#app_user). Operator |
| `granted_by` | uuid | yes | — | → [`membership`](02-identity-and-access.md#membership) |
| `is_emergency` | boolean | no | `false` | — |
| `approved_by_operator` | uuid | yes | — | → [`app_user`](02-identity-and-access.md#app_user). Second operator, emergency only |
| `reason` | text | no | — | — |
| `level` | text | no | `'view'` | One of `view`, `edit` |
| `approved_at` | timestamptz | yes | — | — |
| `expires_at` | timestamptz | yes | — | — |
| `revoked_at` | timestamptz | yes | — | — |

Rules: check `not is_emergency or approved_at is null or (approved_by_operator is not null and approved_by_operator <> requested_by)`; check `approved_at is null or expires_at is not null`; check that `expires_at` is at most 2 hours after `approved_at` in an emergency, and at most 7 days otherwise.

## audit_log

Append-only record of sensitive actions. Tenant-owned, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `actor_type` | text | no | — | One of `member`, `customer`, `visitor`, `ai`, `api_key`, `workflow`, `support`, `system` |
| `actor_id` | uuid | yes | — | — |
| `action` | text | no | — | — |
| `entity_type` | text | yes | — | — |
| `entity_id` | uuid | yes | — | — |
| `before` | jsonb | yes | — | — |
| `after` | jsonb | yes | — | — |
| `ip` | inet | yes | — | — |
| `request_id` | text | yes | — | — |

Rules: index (`tenant_id`, `created_at`); index (`tenant_id`, `entity_type`, `entity_id`).

**Added when needed.** Entries are streamed to the tenant's tools.

## log_stream

Export of the audit log to the tenant's tools. Tenant-owned.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `destination` | text | no | — | One of `https`, `splunk`, `datadog` |
| `url` | text | no | — | — |
| `secret_ref` | text | no | — | — |
| `active` | boolean | no | `true` | — |
| `last_sent_id` | uuid | yes | — | → [`audit_log`](02-identity-and-access.md#audit_log) |
| `last_error` | text | yes | — | — |

## platform_audit_log

Actions by platform operators. Global, append-only.

| Column | Type | Null | Default | Description |
|---|---|---|---|---|
| `operator_id` | uuid | no | — | → [`app_user`](02-identity-and-access.md#app_user) |
| `action` | text | no | — | — |
| `tenant_id` | uuid | yes | — | No foreign key, so entries outlive the tenant |
| `reason` | text | yes | — | — |
| `details` | jsonb | no | `'{}'` | — |

Rules: index (`tenant_id`, `created_at`).
