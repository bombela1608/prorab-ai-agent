-- Full schema. Needs PostgreSQL 15 or later with btree_gist and pgvector.

create extension if not exists btree_gist;
create extension if not exists vector;

-- app_runtime works inside one company. app_system finds companies, signs people in and reads the queues.
do $$ begin create role app_runtime nologin; exception when duplicate_object then null; end $$;
do $$ begin create role app_system nologin; exception when duplicate_object then null; end $$;
-- app_support reads the listed tables and columns of one company while its approved support grant has not ended (see the end of this file). app_purge deletes a company in purging.
do $$ begin create role app_support nologin; exception when duplicate_object then null; end $$;
do $$ begin create role app_purge nologin; exception when duplicate_object then null; end $$;
-- app_demo reads the demo company for a demo session, and can change nothing.
do $$ begin create role app_demo nologin; exception when duplicate_object then null; end $$;

create function app_tenant_id() returns uuid language sql stable as
$$ select nullif(current_setting('app.tenant_id', true), '')::uuid $$;

-- plpgsql, because the tables are created later. Both run with the rights of the caller.
create function support_is_open() returns boolean language plpgsql stable as $$
begin
  return exists (select 1 from support_access_grant
    where tenant_id = app_tenant_id() and approved_at is not null and revoked_at is null and expires_at > now());
end $$;

create function purge_is_open() returns boolean language plpgsql stable as $$
begin
  return exists (select 1 from tenant where id = app_tenant_id() and status = 'purging');
end $$;

create function demo_is_open() returns boolean language plpgsql stable as $$
begin
  return exists (select 1 from tenant where id = app_tenant_id() and is_demo);
end $$;

-- An old copy of the demo company, after the switch to a new one.
create function old_demo_is_open() returns boolean language plpgsql stable as $$
begin
  return exists (select 1 from tenant where id = app_tenant_id() and is_demo and slug like 'demo-old-%');
end $$;

create function apply_tenant_policy(t regclass, changeable boolean default true) returns void language plpgsql as $$
begin
  execute format('alter table %s enable row level security', t);
  execute format('alter table %s force row level security', t);
  execute format('create policy tenant_isolation on %s to app_runtime
    using (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)
    with check (tenant_id = nullif(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  execute format('grant select, insert on %s to app_runtime', t);
  if changeable then
    execute format('grant update, delete on %s to app_runtime', t);
  end if;
  -- The inner select lets PostgreSQL check once per query, not once per row.
  if t::text <> 'support_access_grant' then
    execute format('create policy support_view on %s for select to app_support
      using (tenant_id = app_tenant_id() and (select support_is_open()))', t);
  end if;
  execute format('create policy purge on %s to app_purge
    using (tenant_id = app_tenant_id() and (select purge_is_open())) with check (false)', t);
  execute format('grant select, delete on %s to app_purge', t);
  execute format('create policy old_demo on %s to app_purge
    using (tenant_id = app_tenant_id() and (select old_demo_is_open())) with check (false)', t);
  execute format('create policy demo_view on %s for select to app_demo
    using (tenant_id = app_tenant_id() and (select demo_is_open()))', t);
  execute format('grant select on %s to app_demo', t);
end $$;

create table tenant (
  id uuid primary key,
  slug text not null,
  legal_name text not null,
  industry text not null,
  status text not null default 'provisioning' check (status in ('provisioning', 'active', 'purging', 'read_only', 'suspended', 'closing', 'deleted')),
  platform_hold boolean not null default false,
  legal_hold boolean not null default false,
  country text not null,
  time_zone text not null,
  currency char(3) not null,
  locale text not null default 'en-US',
  is_demo boolean not null default false,
  closing_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (slug)
);
grant select, insert, update, delete on tenant to app_system;
alter table tenant enable row level security;
alter table tenant force row level security;
create policy own_tenant on tenant to app_runtime
  using (id = nullif(current_setting('app.tenant_id', true), '')::uuid);
create policy system_access on tenant to app_system using (true) with check (true);
grant select, update on tenant to app_runtime;
create policy own_tenant_purge on tenant for select to app_purge using (id = app_tenant_id());
grant select on tenant to app_purge;
create policy own_tenant_support on tenant for select to app_support using (id = app_tenant_id() and (select support_is_open()));
grant select on tenant to app_support;
create policy own_tenant_demo on tenant for select to app_demo using (id = app_tenant_id() and is_demo);
grant select on tenant to app_demo;

create table tenant_domain (
  id uuid primary key,
  tenant_id uuid not null,
  hostname text not null,
  kind text not null check (kind in ('subdomain', 'custom')),
  verified_at timestamptz,
  last_checked_at timestamptz,
  failed_since timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (hostname)
);
create index on tenant_domain (tenant_id);
grant select, insert, update, delete on tenant_domain to app_system;
grant select on tenant_domain to app_runtime;
grant select on tenant_domain to app_demo;

create table tenant_setting (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  key text not null,
  value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, key)
);
select apply_tenant_policy('tenant_setting');

create table location (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  address jsonb,
  geo point,
  time_zone text not null,
  business_hours jsonb not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('location');

alter table tenant_domain add foreign key (tenant_id) references tenant (id);

create table account_message (
  id uuid primary key,
  email text not null,
  template text not null,
  locale text not null,
  payload jsonb not null default '{}',
  dedup_key text not null,
  provider_ref text,
  sent_at timestamptz,
  failed_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (dedup_key)
);
create index on account_message (email, created_at);
grant select, insert, update, delete on account_message to app_system;

create table state_transition (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  entity_type text not null,
  entity_id uuid not null,
  from_state text,
  event text not null,
  to_state text not null,
  actor_type text not null check (actor_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  actor_id uuid,
  reason text,
  event_id uuid not null,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, event_id, entity_type, entity_id)
);
create index on state_transition (tenant_id, entity_type, entity_id, created_at);
select apply_tenant_policy('state_transition', false);
-- customerAnonymise empties the reasons of a customer's records. No other column changes.
grant update (reason) on state_transition to app_runtime;

create table outbox_event (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  event_type text not null,
  entity_type text not null,
  entity_id uuid not null,
  payload jsonb not null,
  published_at timestamptz,
  attempts integer not null default 0,
  next_attempt_at timestamptz,
  claimed_at timestamptz,
  failed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on outbox_event (created_at) where published_at is null and failed_at is null;
select apply_tenant_policy('outbox_event');
create policy system_access on outbox_event to app_system using (true) with check (true);
grant select, update, delete on outbox_event to app_system;

create table timer (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  entity_type text not null,
  entity_id uuid not null,
  event text not null,
  fire_at timestamptz not null,
  claimed_until timestamptz,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, entity_type, entity_id, event, fire_at)
);
create index on timer (fire_at) where done_at is null;
select apply_tenant_policy('timer');
create policy system_access on timer to app_system using (true) with check (true);
grant select, update, delete on timer to app_system;

create table example_record (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  entity_type text not null,
  entity_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, entity_type, entity_id)
);
select apply_tenant_policy('example_record');

create table rate_limit (
  id uuid primary key,
  key text not null,
  window_start timestamptz not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (key, window_start)
);
create index on rate_limit (window_start);
grant select, insert, update, delete on rate_limit to app_system;

create table idempotency_record (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  key uuid not null,
  actor_id text not null,
  request_hash text not null,
  response jsonb,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, actor_id, key)
);
create index on idempotency_record (tenant_id, expires_at);
select apply_tenant_policy('idempotency_record');

create table terms_acceptance (
  id uuid primary key,
  user_id uuid not null,
  tenant_id uuid,
  document text not null check (document in ('terms', 'privacy', 'dpa')),
  document_version text not null,
  ip inet,
  created_at timestamptz not null default now(),
  unique (user_id, tenant_id, document, document_version)
);
grant select, insert on terms_acceptance to app_system;

create table app_user (
  id uuid primary key,
  email text not null,
  full_name text not null,
  phone text,
  email_verified_at timestamptz,
  mfa_enrolled_at timestamptz,
  disabled_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (email)
);
grant select, insert, update, delete on app_user to app_system;

create table auth_identity (
  id uuid primary key,
  user_id uuid not null,
  provider text not null check (provider in ('password', 'google', 'microsoft', 'oidc', 'saml')),
  subject text not null,
  secret_hash text,
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (provider, subject)
);
create index on auth_identity (user_id);
grant select, insert, update, delete on auth_identity to app_system;

create table auth_token (
  id uuid primary key,
  token_hash text not null,
  purpose text not null check (purpose in ('verify_email', 'reset_password', 'magic_link', 'invitation', 'verify_contact')),
  subject_type text not null check (subject_type in ('app_user', 'customer_account', 'membership', 'customer')),
  subject_id uuid not null,
  tenant_id uuid,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  email text,
  code_hash text,
  browser_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (token_hash),
  check (subject_type <> 'customer_account' or (tenant_id is not null and email is not null))
);
create index on auth_token (expires_at);
grant select, insert, update, delete on auth_token to app_system;

create table user_session (
  id uuid primary key,
  token_hash text not null,
  subject_type text not null check (subject_type in ('app_user', 'customer_account', 'operator')),
  subject_id uuid not null,
  tenant_id uuid,
  device_name text,
  ip inet,
  last_seen_at timestamptz not null,
  expires_at timestamptz not null,
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (token_hash)
);
create index on user_session (subject_type, subject_id);
grant select, insert, update, delete on user_session to app_system;

create table membership (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  user_id uuid,
  email text not null,
  role_id uuid not null,
  status text not null default 'invited' check (status in ('invited', 'active', 'removed', 'suspended')),
  is_owner boolean not null default false,
  all_locations boolean not null default true,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, email)
);
create unique index on membership (tenant_id, user_id) where user_id is not null;
create index on membership (tenant_id, user_id);
select apply_tenant_policy('membership');
create policy system_access on membership to app_system using (true) with check (true);
grant select, update on membership to app_system;

create table membership_location (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  membership_id uuid not null,
  location_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, membership_id, location_id)
);
select apply_tenant_policy('membership_location');

create table role (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  key text not null,
  name text not null,
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, key)
);
select apply_tenant_policy('role');

create table role_permission (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  role_id uuid not null,
  permission text not null,
  scope text not null check (scope in ('all', 'location', 'own')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, role_id, permission)
);
select apply_tenant_policy('role_permission');

create table audit_log (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  actor_type text not null check (actor_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  actor_id uuid,
  action text not null,
  entity_type text,
  entity_id uuid,
  before jsonb,
  after jsonb,
  ip inet,
  request_id text,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on audit_log (tenant_id, created_at);
create index on audit_log (tenant_id, entity_type, entity_id);
select apply_tenant_policy('audit_log', false);
-- The cleaning deletes entries older than 2 years. The restrictive policy keeps younger entries.
create policy retention on audit_log as restrictive for delete to app_runtime using (created_at < now() - interval '2 years');
grant delete on audit_log to app_runtime;

create table employee (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  membership_id uuid,
  full_name text not null,
  position text,
  phone text,
  hired_on date,
  left_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (left_on is null or hired_on is null or left_on >= hired_on)
);
create unique index on employee (tenant_id, membership_id) where membership_id is not null;
select apply_tenant_policy('employee');

alter table account_message
  add user_id uuid,
  add attempts integer not null default 0,
  add next_attempt_at timestamptz;

alter table tenant_setting
  add changed_by uuid;

alter table terms_acceptance add foreign key (user_id) references app_user (id);
alter table terms_acceptance add foreign key (tenant_id) references tenant (id);
alter table auth_identity add foreign key (user_id) references app_user (id);
alter table auth_token add foreign key (tenant_id) references tenant (id);
alter table user_session add foreign key (tenant_id) references tenant (id);
alter table membership add foreign key (user_id) references app_user (id);
alter table membership add foreign key (tenant_id, role_id) references role (tenant_id, id);
alter table membership_location add foreign key (tenant_id, membership_id) references membership (tenant_id, id);
alter table membership_location add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table role_permission add foreign key (tenant_id, role_id) references role (tenant_id, id);
alter table employee add foreign key (tenant_id, membership_id) references membership (tenant_id, id);
alter table account_message add foreign key (user_id) references app_user (id);
alter table tenant_setting add foreign key (tenant_id, changed_by) references membership (tenant_id, id);
alter table app_user enable row level security;
alter table app_user force row level security;
create policy system_access on app_user to app_system using (true) with check (true);
create policy colleagues on app_user for select to app_runtime
  using (exists (select 1 from membership m where m.user_id = app_user.id));
grant select on app_user to app_runtime;
create policy demo_colleagues on app_user for select to app_demo
  using (exists (select 1 from membership m where m.user_id = app_user.id));
grant select on app_user to app_demo;

create table notification (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  recipient_type text not null check (recipient_type in ('membership', 'customer')),
  recipient_id uuid not null,
  topic text not null,
  channel text not null check (channel in ('in_app', 'email', 'sms', 'push')),
  template text not null,
  payload jsonb not null default '{}',
  subject_type text,
  subject_id uuid,
  dedup_key text not null,
  send_after timestamptz,
  sending_at timestamptz,
  sent_at timestamptz,
  failed_at timestamptz,
  error text,
  attempts integer not null default 0,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, dedup_key, recipient_id, channel)
);
create index on notification (tenant_id, recipient_id, created_at);
create index on notification (tenant_id, send_after) where channel = 'email' and sent_at is null and failed_at is null;
select apply_tenant_policy('notification');

create table file_object (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  storage_key text not null,
  name text not null,
  mime_type text not null,
  size_bytes bigint not null,
  checksum text,
  scan_state text not null default 'pending' check (scan_state in ('pending', 'clean', 'rejected')),
  uploaded_by_type text not null check (uploaded_by_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  uploaded_by_id uuid,
  retention_until timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, storage_key),
  check (size_bytes >= 0)
);
select apply_tenant_policy('file_object');

create table attachment (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  file_id uuid not null,
  subject_type text not null,
  subject_id uuid not null,
  visibility text not null default 'internal' check (visibility in ('internal', 'customer')),
  added_by_type text not null check (added_by_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  added_by_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, subject_type, subject_id, file_id)
);
select apply_tenant_policy('attachment');

alter table attachment add foreign key (tenant_id, file_id) references file_object (tenant_id, id);

create table customer (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null default 'person' check (kind in ('person', 'company')),
  display_name text not null,
  owner_membership_id uuid,
  preferred_channel text check (preferred_channel in ('email', 'sms', 'phone', 'whatsapp', 'facebook')),
  locale text,
  custom jsonb not null default '{}',
  merged_into_id uuid,
  anonymised_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create index on customer (tenant_id, display_name);
select apply_tenant_policy('customer');

create table customer_contact (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  customer_id uuid not null,
  name text,
  kind text not null check (kind in ('phone', 'email', 'messenger')),
  value text not null,
  value_normalized text not null,
  is_primary boolean not null default false,
  bounced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, customer_id, kind, value_normalized)
);
create index on customer_contact (tenant_id, kind, value_normalized);
create unique index on customer_contact (tenant_id, customer_id, kind) where is_primary;
select apply_tenant_policy('customer_contact');

create table customer_address (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  customer_id uuid not null,
  label text,
  address jsonb not null,
  geo point,
  access_notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create index on customer_address (tenant_id, customer_id);
select apply_tenant_policy('customer_address');

create table lead_source (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('web_form', 'chat', 'phone', 'email', 'social', 'marketplace', 'ads', 'manual')),
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('lead_source');

create table pipeline (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
create unique index on pipeline (tenant_id) where is_default;
select apply_tenant_policy('pipeline');

create table pipeline_stage (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  pipeline_id uuid not null,
  name text not null,
  position integer not null,
  lead_status text not null check (lead_status in ('new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'disqualified')),
  sla_minutes integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, pipeline_id, position) deferrable initially deferred,
  unique (tenant_id, pipeline_id, name)
);
select apply_tenant_policy('pipeline_stage');

create table lead (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  customer_id uuid,
  source_id uuid not null,
  stage_id uuid not null,
  status text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'quoted', 'won', 'lost', 'disqualified')),
  contact_name text,
  contact_phone text,
  contact_email text,
  need text,
  estimated_value bigint,
  currency char(3) not null,
  owner_membership_id uuid,
  first_response_due_at timestamptz,
  lost_reason text,
  duplicate_of_id uuid,
  custom jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (status <> 'lost' or lost_reason is not null)
);
create index on lead (tenant_id, status, stage_id);
create index on lead (tenant_id, customer_id);
select apply_tenant_policy('lead');

create table note (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  subject_type text not null,
  subject_id uuid not null,
  author_membership_id uuid not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create index on note (tenant_id, subject_type, subject_id);
select apply_tenant_policy('note');

alter table customer add foreign key (tenant_id, owner_membership_id) references membership (tenant_id, id);
alter table customer add foreign key (tenant_id, merged_into_id) references customer (tenant_id, id);
alter table customer_contact add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table customer_address add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table pipeline_stage add foreign key (tenant_id, pipeline_id) references pipeline (tenant_id, id);
alter table lead add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table lead add foreign key (tenant_id, source_id) references lead_source (tenant_id, id);
alter table lead add foreign key (tenant_id, stage_id) references pipeline_stage (tenant_id, id);
alter table lead add foreign key (tenant_id, owner_membership_id) references membership (tenant_id, id);
alter table lead add foreign key (tenant_id, duplicate_of_id) references lead (tenant_id, id);
alter table note add foreign key (tenant_id, author_membership_id) references membership (tenant_id, id);

create table catalog_item (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('service', 'product', 'material', 'bundle')),
  sku text,
  barcode text,
  name text not null,
  description text,
  unit text not null default 'each',
  duration_minutes integer,
  track_stock boolean not null default false,
  tax_category text not null default 'standard',
  custom jsonb not null default '{}',
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (kind <> 'service' or duration_minutes > 0)
);
create unique index on catalog_item (tenant_id, sku) where sku is not null;
create unique index on catalog_item (tenant_id, barcode) where barcode is not null;
select apply_tenant_policy('catalog_item');

create table price_list (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  currency char(3) not null,
  location_id uuid,
  customer_id uuid,
  is_default boolean not null default false,
  valid_from date,
  valid_to date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
create unique index on price_list (tenant_id, currency) where is_default;
select apply_tenant_policy('price_list');

create table price (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  price_list_id uuid not null,
  catalog_item_id uuid not null,
  amount bigint not null,
  min_quantity numeric(14,4) not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, price_list_id, catalog_item_id, min_quantity),
  check (amount >= 0)
);
select apply_tenant_policy('price');

create table tax_rate (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  jurisdiction text not null,
  tax_category text not null,
  rate numeric(7,6) not null,
  valid_from date not null,
  valid_to date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, jurisdiction, tax_category, valid_from),
  check (rate >= 0 and rate < 1)
);
select apply_tenant_policy('tax_rate');

alter table price_list add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table price_list add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table price add foreign key (tenant_id, price_list_id) references price_list (tenant_id, id);
alter table price add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);

create table sales_order (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  number text not null,
  name text,
  customer_id uuid not null,
  location_id uuid not null,
  lead_id uuid,
  source_id uuid,
  address_id uuid,
  status text not null default 'requested' check (status in ('requested', 'confirmed', 'cancelled', 'in_progress', 'on_hold', 'completed', 'closed')),
  hold_reason text check (hold_reason in ('parts', 'payment', 'customer', 'other')),
  cancel_reason text,
  requested_from timestamptz,
  requested_to timestamptz,
  subtotal bigint not null,
  discount_total bigint not null default 0,
  tax_total bigint not null,
  total bigint not null,
  currency char(3) not null,
  confirmed_at timestamptz,
  completed_at timestamptz,
  custom jsonb not null default '{}',
  created_by_type text not null check (created_by_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  created_by_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, number),
  check (status <> 'on_hold' or hold_reason is not null)
);
create index on sales_order (tenant_id, customer_id);
create index on sales_order (tenant_id, status, location_id);
select apply_tenant_policy('sales_order');

create table order_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  order_id uuid not null,
  position integer not null,
  catalog_item_id uuid,
  description text not null,
  quantity numeric(14,4) not null,
  unit_price bigint not null,
  discount bigint not null default 0,
  tax_rate numeric(7,6) not null default 0,
  total bigint not null,
  fulfilment text not null check (fulfilment in ('appointment', 'delivery', 'pickup', 'production')),
  fulfilled_quantity numeric(14,4) not null default 0,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, order_id, position),
  check (fulfilled_quantity >= 0 and fulfilled_quantity <= quantity),
  constraint line_amounts check (quantity > 0 and unit_price >= 0 and discount between 0 and quantity * unit_price)
);
select apply_tenant_policy('order_line');

create table document_sequence (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('quote', 'sales_order', 'invoice', 'credit_note', 'receipt', 'purchase_order', 'production_order')),
  prefix text not null,
  next_value bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, kind)
);
select apply_tenant_policy('document_sequence');

alter table sales_order add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table sales_order add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table sales_order add foreign key (tenant_id, lead_id) references lead (tenant_id, id);
alter table sales_order add foreign key (tenant_id, source_id) references lead_source (tenant_id, id);
alter table sales_order add foreign key (tenant_id, address_id) references customer_address (tenant_id, id);
alter table order_line add foreign key (tenant_id, order_id) references sales_order (tenant_id, id);
alter table order_line add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);

create table time_off (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  employee_id uuid not null,
  kind text not null check (kind in ('vacation', 'sick', 'unpaid', 'other')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  decision text check (decision in ('approved', 'rejected')),
  approved_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (ends_at > starts_at)
);
create index on time_off (tenant_id, employee_id, starts_at);
select apply_tenant_policy('time_off');

create table appointment (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  order_id uuid,
  kind text not null check (kind in ('on_site', 'on_premises', 'remote', 'reservation')),
  status text not null default 'held' check (status in ('held', 'scheduled', 'cancelled', 'en_route', 'arrived', 'in_progress', 'no_show', 'completed', 'incomplete')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  hold_expires_at timestamptz,
  address_id uuid,
  location_id uuid not null,
  follow_up_of_id uuid,
  cancel_reason text,
  departed_at timestamptz,
  arrived_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (ends_at > starts_at),
  check (status <> 'held' or hold_expires_at is not null),
  constraint appointment_on_site_address check (kind <> 'on_site' or address_id is not null)
);
create index on appointment (tenant_id, starts_at);
create index on appointment (tenant_id, order_id);
select apply_tenant_policy('appointment');

create table appointment_assignment (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  appointment_id uuid not null,
  employee_id uuid not null,
  is_lead boolean not null default false,
  period tstzrange not null,
  is_blocking boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, appointment_id, employee_id),
  exclude using gist (tenant_id with =, employee_id with =, period with &&) where (is_blocking)
);
select apply_tenant_policy('appointment_assignment');

alter table time_off add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table time_off add foreign key (tenant_id, approved_by) references membership (tenant_id, id);
alter table appointment add foreign key (tenant_id, order_id) references sales_order (tenant_id, id);
alter table appointment add foreign key (tenant_id, address_id) references customer_address (tenant_id, id);
alter table appointment add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table appointment add foreign key (tenant_id, follow_up_of_id) references appointment (tenant_id, id);
alter table appointment_assignment add foreign key (tenant_id, appointment_id) references appointment (tenant_id, id);
alter table appointment_assignment add foreign key (tenant_id, employee_id) references employee (tenant_id, id);

create table invoice (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  number text,
  customer_id uuid not null,
  order_id uuid,
  kind text not null check (kind in ('deposit', 'final', 'standalone')),
  status text not null default 'draft' check (status in ('draft', 'open', 'void', 'partially_paid', 'paid', 'uncollectible')),
  issued_at timestamptz,
  due_at timestamptz,
  subtotal bigint not null,
  tax_total bigint not null,
  total bigint not null,
  balance bigint not null,
  currency char(3) not null,
  pdf_file_id uuid,
  sent_to text,
  sent_at timestamptz,
  send_failed_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (status in ('draft','void') or number is not null),
  check (total >= 0)
);
create unique index on invoice (tenant_id, number) where number is not null;
create index on invoice (tenant_id, customer_id);
create index on invoice (tenant_id, status, due_at);
select apply_tenant_policy('invoice');

create table invoice_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  invoice_id uuid not null,
  position integer not null,
  order_line_id uuid,
  deposit_invoice_id uuid,
  catalog_item_id uuid,
  description text not null,
  quantity numeric(14,4) not null,
  unit_price bigint not null,
  discount bigint not null default 0,
  tax_rate numeric(7,6) not null default 0,
  total bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, invoice_id, position),
  -- The line that subtracts a deposit is the only negative line.
  constraint line_amounts check (deposit_invoice_id is not null or (quantity > 0 and unit_price >= 0 and discount between 0 and quantity * unit_price))
);
select apply_tenant_policy('invoice_line');

create table payment (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  customer_id uuid not null,
  order_id uuid,
  method text not null check (method in ('card', 'wallet', 'cash', 'check', 'bank')),
  status text not null default 'pending' check (status in ('pending', 'authorized', 'succeeded', 'failed', 'cancelled', 'partially_refunded', 'refunded', 'disputed', 'charged_back')),
  amount bigint not null,
  captured_amount bigint not null default 0,
  currency char(3) not null,
  collected_by_employee_id uuid,
  received_on date not null,
  handed_over_at timestamptz,
  provider text,
  provider_ref text,
  provider_account_ref text,
  idempotency_key text not null,
  failure_reason text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  check (amount > 0 and captured_amount between 0 and amount)
);
create unique index on payment (tenant_id, provider, provider_ref) where provider_ref is not null;
create index on payment (tenant_id, customer_id, created_at);
create index on payment (tenant_id, order_id);
select apply_tenant_policy('payment');

create table payment_allocation (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  payment_id uuid not null,
  invoice_id uuid not null,
  amount bigint not null,
  reversed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (amount > 0)
);
create index on payment_allocation (tenant_id, invoice_id);
create index on payment_allocation (tenant_id, payment_id);
select apply_tenant_policy('payment_allocation');

alter table invoice add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table invoice add foreign key (tenant_id, order_id) references sales_order (tenant_id, id);
alter table invoice add foreign key (tenant_id, pdf_file_id) references file_object (tenant_id, id);
alter table invoice_line add foreign key (tenant_id, invoice_id) references invoice (tenant_id, id);
alter table invoice_line add foreign key (tenant_id, order_line_id) references order_line (tenant_id, id);
alter table invoice_line add foreign key (tenant_id, deposit_invoice_id) references invoice (tenant_id, id);
alter table invoice_line add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table payment add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table payment add foreign key (tenant_id, order_id) references sales_order (tenant_id, id);
alter table payment add foreign key (tenant_id, collected_by_employee_id) references employee (tenant_id, id);
alter table payment_allocation add foreign key (tenant_id, payment_id) references payment (tenant_id, id);
alter table payment_allocation add foreign key (tenant_id, invoice_id) references invoice (tenant_id, id);

create table channel_account (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('web', 'phone', 'sms', 'email', 'whatsapp', 'facebook')),
  name text not null,
  address text,
  public_key text,
  allowed_origins text[] not null default '{}',
  registration text not null default 'none' check (registration in ('none', 'pending', 'approved', 'rejected')),
  provider_ref text,
  settings jsonb not null default '{}',
  last_seen_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (kind, address),
  unique (public_key)
);
select apply_tenant_policy('channel_account');
create policy system_access on channel_account to app_system using (true) with check (true);
grant select, update on channel_account to app_system;

create table conversation (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  channel_account_id uuid,
  audience text not null check (audience in ('customer', 'staff')),
  customer_id uuid,
  visitor_name text,
  visitor_token_hash text,
  visitor_phone text,
  visitor_email text,
  customer_verified_at timestamptz,
  status text not null default 'received' check (status in ('received', 'ai_active', 'human_queued', 'waiting_customer', 'resolved', 'human_active', 'closed')),
  handled_by text check (handled_by in ('ai', 'human')),
  assignee_membership_id uuid,
  intent text,
  summary text,
  locale text,
  previous_id uuid,
  ai_turn integer not null default 0,
  ai_shown_turn integer,
  is_spam boolean not null default false,
  waiting_since timestamptz,
  last_message_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create index on conversation (tenant_id, status, last_message_at);
create index on conversation (tenant_id, customer_id);
create index on conversation (tenant_id, visitor_token_hash);
create index on conversation (tenant_id, visitor_phone);
create index on conversation (tenant_id, visitor_email);
select apply_tenant_policy('conversation');

create table message (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  conversation_id uuid not null,
  author_type text not null check (author_type in ('customer', 'staff', 'ai', 'system')),
  author_id uuid,
  channel text not null check (channel in ('web', 'phone', 'sms', 'email', 'whatsapp', 'facebook')),
  kind text not null default 'text' check (kind in ('text', 'proposal', 'booking', 'event')),
  body text not null,
  data jsonb,
  ai_run_id uuid,
  client_id uuid,
  is_internal boolean not null default false,
  provider_ref text,
  delivery_state text not null default 'pending' check (delivery_state in ('writing', 'pending', 'sent', 'delivered', 'failed', 'dropped')),
  delivery_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (kind in ('text', 'event') or data is not null)
);
create unique index on message (tenant_id, conversation_id, client_id) where client_id is not null;
create index on message (tenant_id, conversation_id, created_at);
create unique index on message (tenant_id, conversation_id, provider_ref) where provider_ref is not null;
select apply_tenant_policy('message');

alter table conversation add foreign key (tenant_id, channel_account_id) references channel_account (tenant_id, id);
alter table conversation add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table conversation add foreign key (tenant_id, assignee_membership_id) references membership (tenant_id, id);
alter table conversation add foreign key (tenant_id, previous_id) references conversation (tenant_id, id);
alter table message add foreign key (tenant_id, conversation_id) references conversation (tenant_id, id);
alter table lead add conversation_id uuid;
alter table lead add foreign key (tenant_id, conversation_id) references conversation (tenant_id, id);
create unique index on lead (tenant_id, conversation_id) where conversation_id is not null;

create table knowledge_document (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  title text not null,
  audience text not null check (audience in ('customer', 'staff')),
  current_version_id uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, title)
);
select apply_tenant_policy('knowledge_document');

create table knowledge_document_version (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  document_id uuid not null,
  version_no integer not null,
  file_id uuid not null,
  status text not null default 'uploaded' check (status in ('uploaded', 'processing', 'failed', 'published', 'in_review', 'archived')),
  checksum text not null,
  error text,
  uploaded_by uuid not null,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, document_id, version_no)
);
create unique index on knowledge_document_version (tenant_id, document_id) where status = 'published';
select apply_tenant_policy('knowledge_document_version');

create table knowledge_chunk (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  version_id uuid not null,
  position integer not null,
  heading text,
  content text not null,
  search tsvector generated always as (to_tsvector('simple', coalesce(heading, '') || ' ' || content)) stored,
  embedding vector(1024) not null,
  embedding_model text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, version_id, position)
);
create index on knowledge_chunk using gin (search);
select apply_tenant_policy('knowledge_chunk', false);
grant delete on knowledge_chunk to app_runtime;

-- knowledge_document.current_version_id has no foreign key: the deletion of a company deletes tables in the order of their references.
alter table knowledge_document_version add foreign key (tenant_id, document_id) references knowledge_document (tenant_id, id);
alter table knowledge_document_version add foreign key (tenant_id, file_id) references file_object (tenant_id, id);
alter table knowledge_document_version add foreign key (tenant_id, uploaded_by) references membership (tenant_id, id);
alter table knowledge_chunk add foreign key (tenant_id, version_id) references knowledge_document_version (tenant_id, id);

create table handoff (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  conversation_id uuid not null,
  ai_run_id uuid,
  reason text not null check (reason in ('low_confidence', 'complaint', 'requested', 'tool_failure', 'provider_failure', 'after_hours', 'cost_limit', 'other_channel')),
  summary text not null,
  requested_at timestamptz not null,
  accepted_by uuid,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create unique index on handoff (tenant_id, conversation_id) where accepted_at is null;
select apply_tenant_policy('handoff');

create table ai_agent (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  audience text not null check (audience in ('customer', 'staff')),
  enabled boolean not null default false,
  tone text not null default 'friendly' check (tone in ('neutral', 'friendly', 'formal')),
  operating_hours jsonb not null,
  instructions text,
  allowed_tools text[] not null default '{}',
  handoff_threshold numeric(7,4) not null default 0.7,
  locales text[] not null default '{en,es}',
  daily_cost_limit bigint,
  currency char(3) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name),
  check (handoff_threshold between 0 and 1)
);
select apply_tenant_policy('ai_agent');

create table ai_run (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  ai_agent_id uuid not null,
  conversation_id uuid,
  model text not null,
  prompt_version text not null,
  confidence numeric(7,4),
  outcome text not null check (outcome in ('replied', 'acted', 'handed_off', 'cancelled', 'failed')),
  input_tokens integer not null,
  output_tokens integer not null,
  cost_micros bigint not null,
  latency_ms integer not null,
  error text,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on ai_run (tenant_id, conversation_id);
create index on ai_run (tenant_id, created_at);
select apply_tenant_policy('ai_run');

create table ai_tool_call (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  ai_run_id uuid not null,
  position integer not null,
  tool text not null,
  arguments jsonb not null,
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, ai_run_id, position)
);
select apply_tenant_policy('ai_tool_call');

create table ai_citation (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  ai_run_id uuid not null,
  chunk_id uuid,
  tool_call_position integer,
  excerpt text not null,
  score numeric(7,4),
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on ai_citation (tenant_id, ai_run_id);
select apply_tenant_policy('ai_citation');

create table ai_cost_hold (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  amount_micros bigint not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on ai_cost_hold (tenant_id, created_at);
select apply_tenant_policy('ai_cost_hold');

alter table handoff add foreign key (tenant_id, conversation_id) references conversation (tenant_id, id);
alter table handoff add foreign key (tenant_id, ai_run_id) references ai_run (tenant_id, id);
alter table handoff add foreign key (tenant_id, accepted_by) references membership (tenant_id, id);
alter table ai_run add foreign key (tenant_id, ai_agent_id) references ai_agent (tenant_id, id);
alter table ai_run add foreign key (tenant_id, conversation_id) references conversation (tenant_id, id);
alter table message add foreign key (tenant_id, ai_run_id) references ai_run (tenant_id, id);
alter table sales_order add conversation_id uuid;
alter table sales_order add foreign key (tenant_id, conversation_id) references conversation (tenant_id, id);
alter table appointment add held_address jsonb;
alter table appointment add conversation_id uuid;
alter table appointment add foreign key (tenant_id, conversation_id) references conversation (tenant_id, id);
create index on appointment (tenant_id, conversation_id);
alter table appointment drop constraint appointment_on_site_address;
alter table appointment add constraint appointment_on_site_address check (kind <> 'on_site' or address_id is not null or held_address is not null or status = 'cancelled');
alter table appointment add check (held_address is null or status = 'held');
alter table catalog_item add place text check (place in ('customer', 'location'));
alter table catalog_item add check ((kind = 'service') = (place is not null));
alter table ai_tool_call add foreign key (tenant_id, ai_run_id) references ai_run (tenant_id, id);
alter table ai_citation add foreign key (tenant_id, ai_run_id) references ai_run (tenant_id, id);
alter table ai_citation add foreign key (tenant_id, chunk_id) references knowledge_chunk (tenant_id, id) on delete set null (chunk_id);

create table task (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  subject_type text,
  subject_id uuid,
  title text not null,
  assignee_membership_id uuid,
  due_at timestamptz,
  done_at timestamptz,
  created_by_type text not null check (created_by_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  created_by_id uuid,
  dedup_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, dedup_key)
);
create index on task (tenant_id, assignee_membership_id, done_at, due_at);
create index on task (tenant_id, subject_type, subject_id);
select apply_tenant_policy('task');

create table tag (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  color text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('tag');

create table tagging (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  tag_id uuid not null,
  subject_type text not null,
  subject_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, tag_id, subject_type, subject_id)
);
create index on tagging (tenant_id, subject_type, subject_id);
select apply_tenant_policy('tagging');

create table custom_field_definition (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  entity_type text not null check (entity_type in ('customer', 'lead', 'sales_order', 'catalog_item')),
  key text not null,
  label text not null,
  type text not null check (type in ('text', 'number', 'date', 'boolean', 'choice')),
  options text[] not null default '{}',
  required boolean not null default false,
  position integer not null default 0,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, entity_type, key)
);
select apply_tenant_policy('custom_field_definition');

create table import_job (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('customer', 'catalog_item', 'order_history')),
  file_id uuid not null,
  mapping jsonb not null,
  total integer not null default 0,
  processed integer not null default 0,
  imported integer not null default 0,
  known integer not null default 0,
  rejected integer not null default 0,
  report_file_id uuid,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (processed = imported + known + rejected and processed <= total)
);
create unique index on import_job (tenant_id) where finished_at is null;
select apply_tenant_policy('import_job');

create table import_job_row (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  job_id uuid not null,
  line integer not null,
  reason text not null check (reason in ('known', 'name_missing', 'contact_missing', 'phone_invalid', 'email_invalid', 'address_incomplete', 'too_long', 'file_refused', 'too_many', 'failed')),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, job_id, line)
);
select apply_tenant_policy('import_job_row', false);

alter table task add foreign key (tenant_id, assignee_membership_id) references membership (tenant_id, id);
alter table tagging add foreign key (tenant_id, tag_id) references tag (tenant_id, id);
alter table import_job add foreign key (tenant_id, file_id) references file_object (tenant_id, id);
alter table import_job add foreign key (tenant_id, report_file_id) references file_object (tenant_id, id);
alter table import_job_row add foreign key (tenant_id, job_id) references import_job (tenant_id, id);

create table skill (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
-- Names are unique in a company without regard to case.
create unique index skill_tenant_id_lower_name_key on skill (tenant_id, lower(name));
select apply_tenant_policy('skill');

create table employee_skill (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  employee_id uuid not null,
  skill_id uuid not null,
  certified_until date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, employee_id, skill_id)
);
select apply_tenant_policy('employee_skill');

create table catalog_category (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  parent_id uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique nulls not distinct (tenant_id, parent_id, name)
);
select apply_tenant_policy('catalog_category');

create table bundle_component (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  bundle_item_id uuid not null,
  component_item_id uuid not null,
  quantity numeric(14,4) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, bundle_item_id, component_item_id),
  check (quantity > 0 and bundle_item_id <> component_item_id)
);
select apply_tenant_policy('bundle_component');

create table service_requirement (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  catalog_item_id uuid not null,
  skill_id uuid,
  resource_kind text,
  quantity integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (num_nonnulls(skill_id, resource_kind) = 1),
  check (quantity > 0)
);
create index on service_requirement (tenant_id, catalog_item_id);
select apply_tenant_policy('service_requirement');

create table service_area (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  location_id uuid not null,
  name text not null,
  postal_codes text[] not null,
  travel_fee bigint not null default 0,
  currency char(3) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, location_id, name)
);
select apply_tenant_policy('service_area');

alter table catalog_item
  add category_id uuid;

alter table employee_skill add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table employee_skill add foreign key (tenant_id, skill_id) references skill (tenant_id, id);
alter table catalog_category add foreign key (tenant_id, parent_id) references catalog_category (tenant_id, id);
alter table bundle_component add foreign key (tenant_id, bundle_item_id) references catalog_item (tenant_id, id);
alter table bundle_component add foreign key (tenant_id, component_item_id) references catalog_item (tenant_id, id);
alter table service_requirement add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table service_requirement add foreign key (tenant_id, skill_id) references skill (tenant_id, id);
alter table service_area add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table catalog_item add foreign key (tenant_id, category_id) references catalog_category (tenant_id, id);

create table quote (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  number text not null,
  revision integer not null default 1,
  lead_id uuid,
  customer_id uuid not null,
  location_id uuid not null,
  address_id uuid,
  status text not null default 'draft' check (status in ('draft', 'sent', 'pending_approval', 'accepted', 'declined', 'expired', 'superseded', 'withdrawn')),
  valid_until date not null,
  subtotal bigint not null,
  discount_total bigint not null default 0,
  tax_total bigint not null,
  total bigint not null,
  currency char(3) not null,
  message text,
  supersedes_id uuid,
  sent_at timestamptz,
  viewed_at timestamptz,
  accepted_name text,
  accepted_note text,
  accepted_ip inet,
  accepted_at timestamptz,
  decline_reason text,
  pdf_file_id uuid,
  pdf_checksum text,
  emailed_at timestamptz,
  accepted_emailed_at timestamptz,
  link_version integer not null default 1,
  created_by_type text not null check (created_by_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  created_by_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, number, revision),
  check (total >= 0)
);
create index on quote (tenant_id, customer_id);
create index on quote (tenant_id, status, valid_until);
select apply_tenant_policy('quote');

create table quote_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  quote_id uuid not null,
  position integer not null,
  catalog_item_id uuid,
  description text not null,
  quantity numeric(14,4) not null,
  unit_price bigint not null,
  discount bigint not null default 0,
  tax_rate numeric(7,6) not null default 0,
  total bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, quote_id, position),
  constraint line_amounts check (quantity > 0 and unit_price >= 0 and discount between 0 and quantity * unit_price)
);
select apply_tenant_policy('quote_line');

create table approval_request (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  subject_type text not null,
  subject_id uuid not null,
  action text not null,
  summary text not null,
  payload jsonb not null default '{}',
  ai_run_id uuid,
  requested_by_type text not null check (requested_by_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  requested_by_id uuid,
  decision text check (decision in ('approved', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  comment text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create unique index on approval_request (tenant_id, subject_type, subject_id, action) where decision is null;
create index on approval_request (tenant_id, decision, expires_at);
select apply_tenant_policy('approval_request');

alter table sales_order
  add quote_id uuid;

alter table ai_tool_call
  add approval_request_id uuid;

alter table quote add foreign key (tenant_id, lead_id) references lead (tenant_id, id);
alter table quote add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table quote add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table quote add foreign key (tenant_id, address_id) references customer_address (tenant_id, id);
alter table quote add foreign key (tenant_id, supersedes_id) references quote (tenant_id, id);
alter table quote add foreign key (tenant_id, pdf_file_id) references file_object (tenant_id, id);
alter table quote_line add foreign key (tenant_id, quote_id) references quote (tenant_id, id);
alter table quote_line add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table approval_request add foreign key (tenant_id, ai_run_id) references ai_run (tenant_id, id);
alter table approval_request add foreign key (tenant_id, decided_by) references membership (tenant_id, id);
alter table sales_order add foreign key (tenant_id, quote_id) references quote (tenant_id, id);
alter table invoice add link_version integer not null default 1;
alter table appointment add link_version integer not null default 1;
alter table ai_tool_call add foreign key (tenant_id, approval_request_id) references approval_request (tenant_id, id);
create unique index on sales_order (tenant_id, quote_id) where quote_id is not null;

create table shift (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  employee_id uuid not null,
  location_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (ends_at > starts_at),
  exclude using gist (tenant_id with =, employee_id with =, tstzrange(starts_at, ends_at) with &&)
);
create index on shift (tenant_id, employee_id, starts_at);
select apply_tenant_policy('shift');

create table time_entry (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  employee_id uuid not null,
  appointment_id uuid,
  started_at timestamptz not null,
  ended_at timestamptz,
  corrected_from_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (ended_at is null or ended_at >= started_at)
);
create unique index on time_entry (tenant_id, employee_id) where ended_at is null;
select apply_tenant_policy('time_entry');

alter table shift add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table shift add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table time_entry add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table time_entry add foreign key (tenant_id, appointment_id) references appointment (tenant_id, id);
alter table time_entry add foreign key (tenant_id, corrected_from_id) references time_entry (tenant_id, id);

create table tenant_branding (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  display_name text not null,
  logo_file_id uuid,
  colors jsonb not null default '{}',
  email_sender text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id)
);
select apply_tenant_policy('tenant_branding');

create table credit_note (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  number text not null,
  invoice_id uuid not null,
  amount bigint not null,
  tax_total bigint not null,
  currency char(3) not null,
  reason text not null,
  issued_by uuid,
  pdf_file_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, number),
  check (amount > 0 and tax_total between 0 and amount)
);
select apply_tenant_policy('credit_note');

alter table tenant_branding add foreign key (tenant_id, logo_file_id) references file_object (tenant_id, id);
alter table credit_note add foreign key (tenant_id, invoice_id) references invoice (tenant_id, id);
alter table payment add checkout_ref text;
alter table payment add checkout_expires_at timestamptz;
alter table payment add checkout_invoice_id uuid;
alter table payment add dispute_reason text;
alter table payment add dispute_due_at timestamptz;
alter table payment add foreign key (tenant_id, checkout_invoice_id) references invoice (tenant_id, id);
create unique index on payment (tenant_id, checkout_invoice_id) where status = 'pending' and checkout_invoice_id is not null;
alter table credit_note add foreign key (tenant_id, issued_by) references membership (tenant_id, id);
alter table credit_note add foreign key (tenant_id, pdf_file_id) references file_object (tenant_id, id);

create table refund (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  payment_id uuid not null,
  invoice_id uuid,
  credit_note_id uuid,
  credit_note_wanted boolean not null default false,
  amount bigint not null,
  currency char(3) not null,
  reason text not null,
  provider text,
  provider_ref text,
  idempotency_key uuid not null,
  settled_at timestamptz,
  failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  check (amount > 0),
  check ((provider is null) = (provider_ref is null))
);
create index on refund (tenant_id, payment_id);
create unique index on refund (tenant_id, provider, provider_ref) where provider_ref is not null;
select apply_tenant_policy('refund');

create table receipt (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  payment_id uuid not null,
  number text not null,
  file_id uuid,
  sent_to text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, number),
  unique (tenant_id, payment_id)
);
select apply_tenant_policy('receipt');

create table integration_provider (
  id uuid primary key,
  key text not null,
  name text not null,
  category text not null check (category in ('crm', 'finance', 'ecommerce', 'communication', 'erp', 'ads', 'banking')),
  auth_kind text not null check (auth_kind in ('oauth2', 'api_key', 'connect')),
  is_native boolean not null default true,
  capabilities jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (key)
);
grant select, insert, update, delete on integration_provider to app_system;
grant select on integration_provider to app_runtime;
grant select on integration_provider to app_demo;

create table integration_connection (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  provider_id uuid not null,
  status text not null default 'authorizing' check (status in ('authorizing', 'connected', 'disconnected', 'degraded', 'needs_reauth')),
  external_account_id text,
  account_name text,
  credential_ref text,
  scopes text[] not null default '{}',
  settings jsonb not null default '{}',
  connected_by uuid,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create unique index on integration_connection (tenant_id, provider_id, external_account_id) where status <> 'disconnected';
create index on integration_connection (tenant_id, status);
select apply_tenant_policy('integration_connection');
create policy system_access on integration_connection to app_system using (true) with check (true);
grant select, update on integration_connection to app_system;

create table inbound_event (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  connection_id uuid,
  source text not null,
  provider_event_id text not null,
  payload jsonb not null,
  processed_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, source, provider_event_id)
);
create index on inbound_event (tenant_id, processed_at);
select apply_tenant_policy('inbound_event');

alter table refund add foreign key (tenant_id, payment_id) references payment (tenant_id, id);
alter table refund add foreign key (tenant_id, invoice_id) references invoice (tenant_id, id);
alter table refund add foreign key (tenant_id, credit_note_id) references credit_note (tenant_id, id);
alter table receipt add foreign key (tenant_id, payment_id) references payment (tenant_id, id);
alter table receipt add foreign key (tenant_id, file_id) references file_object (tenant_id, id);
alter table integration_connection add foreign key (provider_id) references integration_provider (id);
alter table integration_connection add foreign key (tenant_id, connected_by) references membership (tenant_id, id);
alter table inbound_event add foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id);

create table customer_account (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  customer_id uuid not null,
  email text not null,
  secret_hash text,
  terms_version text not null,
  terms_accepted_at timestamptz not null,
  email_verified_at timestamptz,
  disabled_at timestamptz,
  sessions_ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, email),
  check (email = lower(email))
);
create index on customer_account (tenant_id, customer_id);
select apply_tenant_policy('customer_account');

alter table customer_account add foreign key (tenant_id, customer_id) references customer (tenant_id, id);

create table consent (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  customer_id uuid not null,
  purpose text not null check (purpose in ('service', 'reminder', 'marketing', 'recording', 'location')),
  channel text check (channel in ('email', 'sms', 'phone', 'whatsapp', 'facebook', 'push')),
  granted_at timestamptz,
  withdrawn_at timestamptz,
  evidence text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check ((granted_at is null) <> (withdrawn_at is null))
);
create index on consent (tenant_id, customer_id, purpose, channel);
select apply_tenant_policy('consent');
alter table customer add link_version integer not null default 1;
alter table conversation add sender_unverified boolean not null default false;

create table notification_preference (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  membership_id uuid,
  customer_id uuid,
  topic text not null,
  channels text[] not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (num_nonnulls(membership_id, customer_id) = 1)
);
create unique index on notification_preference (tenant_id, membership_id, topic) where membership_id is not null;
create unique index on notification_preference (tenant_id, customer_id, topic) where customer_id is not null;
select apply_tenant_policy('notification_preference');


alter table notification
  add provider_ref text;

alter table consent add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table notification_preference add foreign key (tenant_id, membership_id) references membership (tenant_id, id);
alter table notification_preference add foreign key (tenant_id, customer_id) references customer (tenant_id, id);

create table ai_feedback (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  ai_run_id uuid not null,
  rating integer not null,
  correction text,
  given_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, ai_run_id, given_by),
  check (rating between 1 and 5)
);
select apply_tenant_policy('ai_feedback');

create table evaluation_run (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  ai_agent_id uuid,
  model text not null,
  prompt_version text not null,
  total integer not null,
  passed integer not null,
  attack_total integer not null,
  attack_passed integer not null,
  report_file_id uuid,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (passed <= total and attack_passed <= attack_total)
);
create index on evaluation_run (tenant_id, created_at);
select apply_tenant_policy('evaluation_run');

alter table ai_feedback add foreign key (tenant_id, ai_run_id) references ai_run (tenant_id, id);
alter table ai_feedback add foreign key (tenant_id, given_by) references membership (tenant_id, id);
alter table evaluation_run add foreign key (tenant_id, ai_agent_id) references ai_agent (tenant_id, id);
alter table evaluation_run add foreign key (tenant_id, report_file_id) references file_object (tenant_id, id);

create table workflow (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  enabled boolean not null default false,
  draft jsonb,
  current_version_id uuid,
  template_key text,
  hook_key_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name),
  unique (hook_key_hash)
);
select apply_tenant_policy('workflow');

create table workflow_version (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  workflow_id uuid not null,
  version_no integer not null,
  trigger jsonb not null,
  graph jsonb not null,
  published_by uuid not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, workflow_id, version_no)
);
select apply_tenant_policy('workflow_version');

create table workflow_run (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  workflow_version_id uuid not null,
  trigger_event_id uuid not null,
  parent_run_id uuid,
  depth integer not null default 0,
  status text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'waiting', 'failed', 'awaiting_approval', 'cancelled')),
  current_node_id text,
  resume_at timestamptz,
  context jsonb not null default '{}',
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, workflow_version_id, trigger_event_id),
  check (depth between 0 and 5)
);
create index on workflow_run (tenant_id, status, resume_at);
select apply_tenant_policy('workflow_run');

create table workflow_step_run (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  run_id uuid not null,
  node_id text not null,
  attempt integer not null default 1,
  input jsonb,
  output jsonb,
  error text,
  started_at timestamptz not null,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, run_id, node_id, attempt)
);
select apply_tenant_policy('workflow_step_run');

alter table workflow add foreign key (tenant_id, current_version_id) references workflow_version (tenant_id, id);
alter table workflow_version add foreign key (tenant_id, workflow_id) references workflow (tenant_id, id);
alter table workflow_version add foreign key (tenant_id, published_by) references membership (tenant_id, id);
alter table workflow_run add foreign key (tenant_id, workflow_version_id) references workflow_version (tenant_id, id);
alter table workflow_run add foreign key (tenant_id, parent_run_id) references workflow_run (tenant_id, id);
alter table workflow_step_run add foreign key (tenant_id, run_id) references workflow_run (tenant_id, id);

create table external_ref (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  connection_id uuid not null,
  entity_type text not null,
  entity_id uuid not null,
  external_id text not null,
  sync_hash text,
  synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, connection_id, entity_type, external_id),
  unique (tenant_id, connection_id, entity_type, entity_id)
);
select apply_tenant_policy('external_ref');

create table sync_item (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  connection_id uuid not null,
  entity_type text not null,
  entity_id uuid not null,
  state text not null default 'waiting' check (state in ('waiting', 'blocked', 'done')),
  reason text,
  candidates jsonb not null default '[]',
  attempts integer not null default 0,
  next_attempt_at timestamptz,
  claimed_until timestamptz,
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, connection_id, entity_type, entity_id),
  foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id),
  check (state <> 'blocked' or reason is not null)
);
create index on sync_item (tenant_id, connection_id, state, occurred_at);
select apply_tenant_policy('sync_item');

create table sync_log (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  connection_id uuid not null,
  direction text not null check (direction in ('push', 'pull')),
  entity_type text not null,
  entity_id uuid,
  external_id text,
  outcome text not null check (outcome in ('ok', 'retry', 'failed', 'skipped')),
  error text,
  attempt integer not null default 1,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on sync_log (tenant_id, connection_id, created_at);
create index on sync_log (tenant_id, outcome);
select apply_tenant_policy('sync_log');

alter table integration_connection
  add webhook_secret_ref text,
  add token_expires_at timestamptz;

alter table external_ref add foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id);
alter table sync_log add foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id);

create table api_key (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  prefix text not null,
  key_hash text not null,
  permissions text[] not null,
  created_by uuid not null,
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason in ('revoked', 'creator_left', 'creator_lost_permission')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (key_hash),
  check (expires_at <= created_at + interval '1 year'),
  check ((revoked_at is null) = (revoke_reason is null))
);
select apply_tenant_policy('api_key');
create policy system_access on api_key to app_system using (true) with check (true);
grant select, update on api_key to app_system;

create table webhook_endpoint (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  url text not null,
  secret_ref text not null,
  event_types text[] not null,
  enabled boolean not null default true,
  failing_since timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, url)
);
select apply_tenant_policy('webhook_endpoint');

create table webhook_delivery (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  endpoint_id uuid not null,
  event_id uuid not null,
  event_type text not null,
  attempt integer not null default 0,
  response_code integer,
  error text,
  next_attempt_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, endpoint_id, event_id)
);
create index on webhook_delivery (tenant_id, next_attempt_at);
select apply_tenant_policy('webhook_delivery');

alter table api_key add foreign key (tenant_id, created_by) references membership (tenant_id, id);
alter table webhook_delivery add foreign key (tenant_id, endpoint_id) references webhook_endpoint (tenant_id, id);

create table plan (
  id uuid primary key,
  code text not null check (code in ('trial', 'basic', 'professional', 'enterprise')),
  version_no integer not null,
  name text not null,
  price_monthly bigint,
  price_yearly bigint,
  currency char(3) not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (code, version_no)
);
grant select, insert, update, delete on plan to app_system;
grant select on plan to app_runtime;
grant select on plan to app_demo;

create table plan_entitlement (
  id uuid primary key,
  plan_id uuid not null,
  feature_key text not null,
  enabled boolean not null default true,
  limit_value integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (plan_id, feature_key)
);
grant select, insert, update, delete on plan_entitlement to app_system;
grant select on plan_entitlement to app_runtime;
grant select on plan_entitlement to app_demo;

create table subscription (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  plan_id uuid not null,
  status text not null default 'trialing' check (status in ('trialing', 'active', 'expired', 'cancelled', 'past_due', 'cancelling')),
  billing_period text check (billing_period in ('monthly', 'yearly')),
  trial_ends_at timestamptz,
  period_start timestamptz not null,
  period_end timestamptz not null,
  cancel_reason text,
  provider_customer_ref text,
  provider_ref text,
  payment_method_label text,
  access_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create unique index on subscription (tenant_id) where status not in ('expired','cancelled');
create unique index on subscription (tenant_id, provider_ref) where provider_ref is not null;
select apply_tenant_policy('subscription');
create policy system_access on subscription to app_system using (true) with check (true);
grant select, update on subscription to app_system;

create table entitlement_override (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  feature_key text not null,
  enabled boolean not null default true,
  limit_value integer,
  source text not null default 'contract' check (source in ('contract', 'addon', 'support')),
  reason text not null,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, feature_key)
);
select apply_tenant_policy('entitlement_override');

create table usage_counter (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  feature_key text not null,
  period_start date not null,
  used bigint not null default 0,
  warned_at_percent integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, feature_key, period_start),
  check (used >= 0)
);
select apply_tenant_policy('usage_counter');

alter table plan_entitlement add foreign key (plan_id) references plan (id);
alter table subscription add foreign key (plan_id) references plan (id);

create table tenant_job_step (
  id uuid primary key,
  tenant_id uuid not null,
  job text not null check (job in ('purge', 'provision')),
  step text not null,
  state text not null default 'pending' check (state in ('pending', 'done', 'failed')),
  attempts integer not null default 0,
  error text,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, job, step)
);
create index on tenant_job_step (job, state) where state <> 'done';
grant select, insert, update, delete on tenant_job_step to app_system;

create table data_export (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  scope text not null check (scope in ('tenant', 'customer')),
  customer_id uuid,
  requested_by uuid not null,
  file_id uuid,
  finished_at timestamptz,
  failed_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (scope = 'tenant' or customer_id is not null)
);
create unique index on data_export (tenant_id) where scope = 'tenant' and finished_at is null and failed_at is null;
select apply_tenant_policy('data_export');

alter table tenant_job_step add foreign key (tenant_id) references tenant (id);
alter table data_export add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table data_export add foreign key (tenant_id, requested_by) references membership (tenant_id, id);
alter table data_export add foreign key (tenant_id, file_id) references file_object (tenant_id, id);

alter table file_object
  add scan_ref text;

create table auth_factor (
  id uuid primary key,
  user_id uuid not null,
  kind text not null check (kind in ('totp', 'passkey', 'recovery_code')),
  name text,
  secret_ciphertext bytea,
  credential_id bytea,
  public_key bytea,
  sign_count bigint not null default 0,
  code_hash text,
  confirmed_at timestamptz,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (credential_id),
  check (case kind when 'totp' then secret_ciphertext is not null when 'passkey' then credential_id is not null and public_key is not null else code_hash is not null end)
);
create index on auth_factor (user_id, kind);
grant select, insert, update, delete on auth_factor to app_system;

create table auth_challenge (
  id uuid primary key,
  token_hash text not null,
  kind text not null check (kind in ('mfa', 'oauth', 'passkey', 'confirm')),
  user_id uuid,
  tenant_id uuid,
  payload jsonb not null,
  attempts integer not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (token_hash)
);
create index on auth_challenge (expires_at);
grant select, insert, update, delete on auth_challenge to app_system;

alter table user_session
  add support_grant_id uuid,
  add mfa_at timestamptz,
  add confirmed_at timestamptz;

alter table auth_factor add foreign key (user_id) references app_user (id);
alter table auth_challenge add foreign key (user_id) references app_user (id);
alter table auth_challenge add foreign key (tenant_id) references tenant (id);

create table contract (
  id uuid primary key,
  tenant_id uuid not null,
  reference text not null,
  kind text not null check (kind in ('pilot', 'enterprise')),
  starts_on date not null,
  ends_on date not null,
  file_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (reference),
  check (ends_on > starts_on)
);
grant select, insert, update, delete on contract to app_system;

create table support_access_grant (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  requested_by uuid not null references app_user (id),
  granted_by uuid,
  is_emergency boolean not null default false,
  approved_by_operator uuid references app_user (id),
  reason text not null,
  level text not null default 'view' check (level in ('view', 'edit')),
  approved_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (not is_emergency or approved_at is null or (approved_by_operator is not null and approved_by_operator <> requested_by)),
  check (approved_at is null or expires_at is not null),
  check (expires_at is null or approved_at is null or expires_at <= approved_at + case when is_emergency then interval '2 hours' else interval '7 days' end)
);
select apply_tenant_policy('support_access_grant');
create policy own_grant on support_access_grant for select to app_support using (tenant_id = app_tenant_id());

create table platform_audit_log (
  id uuid primary key,
  operator_id uuid not null references app_user (id),
  action text not null,
  tenant_id uuid,
  reason text,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index on platform_audit_log (tenant_id, created_at);
grant select, insert on platform_audit_log to app_system;

-- An operator is never a member of a company. The triggers run after the change, so row-level security already shows the new row.
alter table app_user add is_operator boolean not null default false;
create function refuse_operator_membership() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'membership' then
    if exists (select 1 from app_user where id = new.user_id and is_operator) then
      raise exception 'an operator cannot be a member' using errcode = 'check_violation';
    end if;
  elsif new.is_operator then
    if exists (select 1 from membership where user_id = new.id) then
      raise exception 'a member cannot be an operator' using errcode = 'check_violation';
    end if;
  end if;
  return null;
end $$;
create trigger refuse_operator after insert or update of user_id on membership
  for each row execute function refuse_operator_membership();
create trigger refuse_member after insert or update of is_operator on app_user
  for each row execute function refuse_operator_membership();

-- Deleting a suspended company needs two operators with the right close.
alter table tenant
  add close_requested_by uuid references app_user (id),
  add close_requested_at timestamptz,
  add check ((close_requested_by is null) = (close_requested_at is null));

alter table subscription
  add contract_id uuid;

alter table contract add foreign key (tenant_id) references tenant (id);
alter table support_access_grant add foreign key (tenant_id, granted_by) references membership (tenant_id, id);
alter table subscription add foreign key (contract_id) references contract (id);
do $$ begin create role app_operator nologin; exception when duplicate_object then null; end $$;
create policy operator_access on tenant for select to app_operator using (true);
grant select on tenant to app_operator;
create policy operator_access on subscription for select to app_operator using (true);
grant select on subscription to app_operator;
grant select on contract to app_operator;
grant select on plan to app_operator;
create policy operator_access on support_access_grant for select to app_operator using (true);
grant select on support_access_grant to app_operator;
grant select on platform_audit_log to app_operator;

alter table message
  add is_ai_assisted boolean not null default false;
alter table quote
  add is_ai_assisted boolean not null default false;

create table device (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  membership_id uuid,
  customer_id uuid,
  platform text not null check (platform in ('ios', 'android')),
  push_token text not null,
  app_version text not null,
  last_seen_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (push_token),
  check (num_nonnulls(membership_id, customer_id) = 1)
);
select apply_tenant_policy('device');

alter table notification
  add device_id uuid;

alter table device add foreign key (tenant_id, membership_id) references membership (tenant_id, id);
alter table device add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table notification add foreign key (tenant_id, device_id) references device (tenant_id, id);

create table route (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  employee_id uuid not null,
  service_date date not null,
  distance_m integer not null default 0,
  duration_s integer not null default 0,
  optimized_at timestamptz,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, employee_id, service_date)
);
select apply_tenant_policy('route');

create table route_stop (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  route_id uuid not null,
  position integer not null,
  appointment_id uuid,
  eta timestamptz,
  eta_notified timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, route_id, position) deferrable initially deferred
);
select apply_tenant_policy('route_stop');

create table position_ping (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  employee_id uuid not null,
  geo point not null,
  accuracy_m integer,
  recorded_at timestamptz not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on position_ping (tenant_id, employee_id, recorded_at);
select apply_tenant_policy('position_ping');

alter table route add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table route_stop add foreign key (tenant_id, route_id) references route (tenant_id, id);
alter table route_stop add foreign key (tenant_id, appointment_id) references appointment (tenant_id, id);
alter table position_ping add foreign key (tenant_id, employee_id) references employee (tenant_id, id);

create table checklist_template (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  catalog_item_id uuid,
  items jsonb not null,
  requires_signature boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('checklist_template');

create table checklist_result (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  appointment_id uuid not null,
  template_id uuid not null,
  items_snapshot jsonb not null,
  answers jsonb not null,
  signed_by text,
  signature_file_id uuid,
  pdf_file_id uuid,
  geo point,
  submitted_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, appointment_id, template_id)
);
select apply_tenant_policy('checklist_result');

alter table payment
  add terminal_reader_ref text,
  add geo point;

alter table receipt
  add signature_file_id uuid;

alter table checklist_template add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table checklist_result add foreign key (tenant_id, appointment_id) references appointment (tenant_id, id);
alter table checklist_result add foreign key (tenant_id, template_id) references checklist_template (tenant_id, id);
alter table checklist_result add foreign key (tenant_id, signature_file_id) references file_object (tenant_id, id);
alter table checklist_result add foreign key (tenant_id, pdf_file_id) references file_object (tenant_id, id);
alter table receipt add foreign key (tenant_id, signature_file_id) references file_object (tenant_id, id);

create table voice_call (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  conversation_id uuid not null,
  provider_ref text not null,
  direction text not null check (direction in ('in', 'out')),
  from_number text not null,
  to_number text not null,
  started_at timestamptz not null,
  duration_s integer,
  outcome text check (outcome in ('ai_resolved', 'transferred', 'voicemail', 'failed')),
  recording_consent boolean not null default false,
  recording_file_id uuid,
  transcript_file_id uuid,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, provider_ref)
);
create index on voice_call (tenant_id, conversation_id);
select apply_tenant_policy('voice_call');

alter table conversation
  add emergency_at timestamptz;

alter table voice_call add foreign key (tenant_id, conversation_id) references conversation (tenant_id, id);
alter table voice_call add foreign key (tenant_id, recording_file_id) references file_object (tenant_id, id);
alter table voice_call add foreign key (tenant_id, transcript_file_id) references file_object (tenant_id, id);

create table message_template (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  channel_kind text not null check (channel_kind in ('whatsapp', 'facebook', 'sms')),
  name text not null,
  locale text not null,
  body text not null,
  approval_state text not null default 'draft' check (approval_state in ('draft', 'pending', 'approved', 'rejected')),
  provider_ref text,
  reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, channel_kind, name, locale)
);
select apply_tenant_policy('message_template');

alter table channel_account
  add messaging_window_hours integer;

create table metric_definition (
  id uuid primary key,
  key text not null,
  name text not null,
  unit text not null check (unit in ('money', 'count', 'percent', 'duration', 'score')),
  description text not null,
  dimensions text[] not null,
  good_direction text not null check (good_direction in ('up', 'down')),
  definition_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (key)
);
grant select, insert, update, delete on metric_definition to app_system;
grant select on metric_definition to app_runtime;
grant select on metric_definition to app_demo;

create table metric_value (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  metric_id uuid not null,
  period_start date not null,
  grain text not null check (grain in ('day', 'week', 'month', 'quarter')),
  dimensions jsonb not null default '{}',
  value numeric(14,4) not null,
  currency text,
  data_version text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, metric_id, grain, period_start, dimensions, data_version)
);
select apply_tenant_policy('metric_value');

alter table metric_value add foreign key (metric_id) references metric_definition (id);

create table report (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  definition jsonb not null,
  schedule text,
  recipients uuid[] not null default '{}',
  last_file_id uuid,
  last_data_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('report');

alter table report add foreign key (tenant_id, last_file_id) references file_object (tenant_id, id);

create table insight (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  metric_id uuid not null,
  period_start date not null,
  period_end date not null,
  compare_start date not null,
  compare_end date not null,
  change numeric(14,4) not null,
  drivers jsonb not null,
  narrative text not null,
  ai_run_id uuid,
  data_version text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on insight (tenant_id, metric_id, period_start);
select apply_tenant_policy('insight');

alter table insight add foreign key (metric_id) references metric_definition (id);
alter table insight add foreign key (tenant_id, ai_run_id) references ai_run (tenant_id, id);

create table forecast (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  metric_id uuid not null,
  filters jsonb not null default '{}',
  model text not null,
  trained_until date not null,
  usual_error numeric(7,4),
  data_version text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);
create index on forecast (tenant_id, metric_id, created_at);
select apply_tenant_policy('forecast');

create table forecast_point (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  forecast_id uuid not null,
  period_start date not null,
  value numeric(14,4) not null,
  low numeric(14,4) not null,
  high numeric(14,4) not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, forecast_id, period_start),
  check (low <= value and value <= high)
);
select apply_tenant_policy('forecast_point');

alter table forecast add foreign key (metric_id) references metric_definition (id);
alter table forecast_point add foreign key (tenant_id, forecast_id) references forecast (tenant_id, id);

create table anomaly (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  metric_id uuid,
  rule_key text,
  period_start date not null,
  dimensions jsonb not null default '{}',
  expected numeric(14,4),
  actual numeric(14,4),
  severity integer not null,
  status text not null default 'detected' check (status in ('detected', 'acknowledged', 'acting', 'resolved', 'dismissed')),
  group_id uuid,
  owner_membership_id uuid,
  review_at timestamptz,
  dismiss_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (num_nonnulls(metric_id, rule_key) = 1),
  check (severity between 1 and 3)
);
create index on anomaly (tenant_id, status, severity);
select apply_tenant_policy('anomaly');

create table recommendation (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  anomaly_id uuid,
  insight_id uuid,
  title text not null,
  workflow_template_key text,
  parameters jsonb not null default '{}',
  expected_effect jsonb not null,
  applied_run_id uuid,
  measured_effect jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (num_nonnulls(anomaly_id, insight_id) = 1)
);
create index on recommendation (tenant_id, anomaly_id);
select apply_tenant_policy('recommendation');

alter table anomaly add foreign key (metric_id) references metric_definition (id);
alter table anomaly add foreign key (tenant_id, group_id) references anomaly (tenant_id, id);
alter table anomaly add foreign key (tenant_id, owner_membership_id) references membership (tenant_id, id);
alter table recommendation add foreign key (tenant_id, anomaly_id) references anomaly (tenant_id, id);
alter table recommendation add foreign key (tenant_id, insight_id) references insight (tenant_id, id);
alter table recommendation add foreign key (tenant_id, applied_run_id) references workflow_run (tenant_id, id);

create table scenario (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  assumptions jsonb not null,
  base_forecast_id uuid,
  result jsonb not null,
  created_by_membership_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('scenario');

alter table scenario add foreign key (tenant_id, base_forecast_id) references forecast (tenant_id, id);
alter table scenario add foreign key (tenant_id, created_by_membership_id) references membership (tenant_id, id);

create table bi_credential (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  username text not null,
  secret_ref text not null,
  created_by_membership_id uuid not null,
  expires_at timestamptz not null,
  allowed_ips cidr[],
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name),
  unique (username),
  check (expires_at <= created_at + interval '90 days')
);
select apply_tenant_policy('bi_credential');

alter table bi_credential add foreign key (tenant_id, created_by_membership_id) references membership (tenant_id, id);

create table field_mapping (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  connection_id uuid not null,
  entity_type text not null,
  local_field text not null,
  remote_field text not null,
  owner text not null check (owner in ('platform', 'external')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, connection_id, entity_type, local_field)
);
select apply_tenant_policy('field_mapping');

alter table integration_connection
  add pull_cursor text;

alter table external_ref
  add remote_updated_at timestamptz;

alter table field_mapping add foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id);

create table warehouse (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  location_id uuid,
  employee_id uuid,
  name text not null,
  kind text not null default 'building' check (kind in ('building', 'vehicle')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('warehouse');

create table stock_level (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  warehouse_id uuid not null,
  catalog_item_id uuid not null,
  on_hand numeric(14,4) not null default 0,
  reserved numeric(14,4) not null default 0,
  unit_cost bigint not null default 0,
  reorder_point numeric(14,4),
  reorder_quantity numeric(14,4),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, warehouse_id, catalog_item_id),
  check (reserved >= 0)
);
select apply_tenant_policy('stock_level');

create table stock_movement (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  warehouse_id uuid not null,
  catalog_item_id uuid not null,
  quantity numeric(14,4) not null,
  reason text not null check (reason in ('receipt', 'sale', 'consumption', 'output', 'transfer', 'defect', 'return', 'adjustment')),
  source_type text,
  source_id uuid,
  transfer_id uuid,
  unit_cost bigint,
  note text,
  actor_type text not null check (actor_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  actor_id uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (quantity <> 0)
);
create index on stock_movement (tenant_id, catalog_item_id, warehouse_id, created_at);
create index on stock_movement (tenant_id, source_type, source_id);
select apply_tenant_policy('stock_movement', false);

create table stock_reservation (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  order_line_id uuid,
  warehouse_id uuid not null,
  catalog_item_id uuid not null,
  quantity numeric(14,4) not null,
  is_shortage boolean not null default false,
  released_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (quantity > 0)
);
create index on stock_reservation (tenant_id, catalog_item_id, warehouse_id);
select apply_tenant_policy('stock_reservation');

create table stock_count (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  warehouse_id uuid not null,
  started_at timestamptz not null,
  posted_at timestamptz,
  started_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create unique index on stock_count (tenant_id, warehouse_id) where posted_at is null;
select apply_tenant_policy('stock_count');

create table stock_count_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  stock_count_id uuid not null,
  catalog_item_id uuid not null,
  expected numeric(14,4) not null,
  counted numeric(14,4),
  counted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, stock_count_id, catalog_item_id)
);
select apply_tenant_policy('stock_count_line');

alter table order_line
  add pickup_warehouse_id uuid;

alter table warehouse add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table warehouse add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table stock_level add foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id);
alter table stock_level add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table stock_movement add foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id);
alter table stock_movement add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table stock_reservation add foreign key (tenant_id, order_line_id) references order_line (tenant_id, id);
alter table stock_reservation add foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id);
alter table stock_reservation add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table stock_count add foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id);
alter table stock_count add foreign key (tenant_id, started_by) references membership (tenant_id, id);
alter table stock_count_line add foreign key (tenant_id, stock_count_id) references stock_count (tenant_id, id);
alter table stock_count_line add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table order_line add foreign key (tenant_id, pickup_warehouse_id) references warehouse (tenant_id, id);

create table supplier (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  email text,
  phone text,
  address jsonb,
  payment_terms_days integer not null default 30,
  currency char(3) not null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('supplier');

create table supplier_item (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  supplier_id uuid not null,
  catalog_item_id uuid not null,
  supplier_sku text,
  unit_cost bigint not null,
  lead_time_days integer not null default 0,
  minimum_quantity numeric(14,4) not null default 1,
  is_preferred boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, supplier_id, catalog_item_id)
);
create unique index on supplier_item (tenant_id, catalog_item_id) where is_preferred;
select apply_tenant_policy('supplier_item');

create table purchase_order (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  number text not null,
  supplier_id uuid not null,
  warehouse_id uuid not null,
  status text not null default 'draft' check (status in ('draft', 'sent', 'pending_approval', 'partially_received', 'received', 'closed_short', 'cancelled')),
  expected_on date,
  total bigint not null,
  currency char(3) not null,
  sent_at timestamptz,
  close_reason text,
  created_by_type text not null check (created_by_type in ('member', 'customer', 'visitor', 'ai', 'api_key', 'workflow', 'support', 'system')),
  created_by_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, number)
);
create index on purchase_order (tenant_id, supplier_id);
create index on purchase_order (tenant_id, status, expected_on);
select apply_tenant_policy('purchase_order');

create table purchase_order_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  purchase_order_id uuid not null,
  position integer not null,
  catalog_item_id uuid not null,
  quantity numeric(14,4) not null,
  received_quantity numeric(14,4) not null default 0,
  unit_cost bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, purchase_order_id, position),
  check (quantity > 0)
);
select apply_tenant_policy('purchase_order_line');

create table goods_receipt (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  purchase_order_id uuid not null,
  received_at timestamptz not null,
  received_by uuid not null,
  document_file_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create index on goods_receipt (tenant_id, purchase_order_id);
select apply_tenant_policy('goods_receipt');

create table goods_receipt_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  goods_receipt_id uuid not null,
  purchase_order_line_id uuid not null,
  accepted numeric(14,4) not null,
  rejected numeric(14,4) not null default 0,
  reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, goods_receipt_id, purchase_order_line_id),
  check (accepted >= 0 and rejected >= 0)
);
select apply_tenant_policy('goods_receipt_line');

alter table supplier_item add foreign key (tenant_id, supplier_id) references supplier (tenant_id, id);
alter table supplier_item add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table purchase_order add foreign key (tenant_id, supplier_id) references supplier (tenant_id, id);
alter table purchase_order add foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id);
alter table purchase_order_line add foreign key (tenant_id, purchase_order_id) references purchase_order (tenant_id, id);
alter table purchase_order_line add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table goods_receipt add foreign key (tenant_id, purchase_order_id) references purchase_order (tenant_id, id);
alter table goods_receipt add foreign key (tenant_id, received_by) references membership (tenant_id, id);
alter table goods_receipt add foreign key (tenant_id, document_file_id) references file_object (tenant_id, id);
alter table goods_receipt_line add foreign key (tenant_id, goods_receipt_id) references goods_receipt (tenant_id, id);
alter table goods_receipt_line add foreign key (tenant_id, purchase_order_line_id) references purchase_order_line (tenant_id, id);

create table resource (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  location_id uuid not null,
  kind text not null check (kind in ('vehicle', 'room', 'table', 'chair', 'workstation', 'other')),
  name text not null,
  capacity integer not null default 1,
  turnover_minutes integer not null default 0,
  combinable_with uuid[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, location_id, name),
  check (capacity > 0)
);
select apply_tenant_policy('resource');

create table bill_of_materials (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  catalog_item_id uuid not null,
  version_no integer not null,
  output_quantity numeric(14,4) not null,
  is_current boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, catalog_item_id, version_no),
  check (output_quantity > 0)
);
create unique index on bill_of_materials (tenant_id, catalog_item_id) where is_current;
select apply_tenant_policy('bill_of_materials');

create table bom_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  bom_id uuid not null,
  material_item_id uuid not null,
  quantity numeric(14,4) not null,
  waste_rate numeric(7,4) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, bom_id, material_item_id),
  check (quantity > 0)
);
select apply_tenant_policy('bom_line');

create table routing_step (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  bom_id uuid not null,
  position integer not null,
  name text not null,
  skill_id uuid,
  resource_kind text,
  standard_minutes integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, bom_id, position)
);
select apply_tenant_policy('routing_step');

create table production_order (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  number text not null,
  order_line_id uuid,
  bom_id uuid not null,
  warehouse_id uuid not null,
  status text not null default 'planned' check (status in ('planned', 'released', 'in_progress', 'paused', 'quality_check', 'completed', 'cancelled')),
  quantity numeric(14,4) not null,
  good_quantity numeric(14,4) not null default 0,
  scrap_quantity numeric(14,4) not null default 0,
  planned_start timestamptz,
  due_at timestamptz not null,
  unit_cost bigint,
  pause_reason text,
  cancel_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, number),
  check (quantity > 0)
);
create index on production_order (tenant_id, status, due_at);
select apply_tenant_policy('production_order');

create table production_step (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  production_order_id uuid not null,
  routing_step_id uuid,
  position integer not null,
  name text not null,
  employee_id uuid,
  resource_id uuid,
  planned_start timestamptz,
  planned_end timestamptz,
  started_at timestamptz,
  finished_at timestamptz,
  deviation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, production_order_id, position)
);
create index on production_step (tenant_id, resource_id, planned_start);
select apply_tenant_policy('production_step');

alter table time_entry
  add production_step_id uuid;

alter table stock_reservation
  add production_order_id uuid;

alter table resource add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table bill_of_materials add foreign key (tenant_id, catalog_item_id) references catalog_item (tenant_id, id);
alter table bom_line add foreign key (tenant_id, bom_id) references bill_of_materials (tenant_id, id);
alter table bom_line add foreign key (tenant_id, material_item_id) references catalog_item (tenant_id, id);
alter table routing_step add foreign key (tenant_id, bom_id) references bill_of_materials (tenant_id, id);
alter table routing_step add foreign key (tenant_id, skill_id) references skill (tenant_id, id);
alter table production_order add foreign key (tenant_id, order_line_id) references order_line (tenant_id, id);
alter table production_order add foreign key (tenant_id, bom_id) references bill_of_materials (tenant_id, id);
alter table production_order add foreign key (tenant_id, warehouse_id) references warehouse (tenant_id, id);
alter table production_step add foreign key (tenant_id, production_order_id) references production_order (tenant_id, id);
alter table production_step add foreign key (tenant_id, routing_step_id) references routing_step (tenant_id, id);
alter table production_step add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table production_step add foreign key (tenant_id, resource_id) references resource (tenant_id, id);
alter table time_entry add foreign key (tenant_id, production_step_id) references production_step (tenant_id, id);
alter table stock_reservation add foreign key (tenant_id, production_order_id) references production_order (tenant_id, id);
alter table stock_reservation add check (num_nonnulls(order_line_id, production_order_id) = 1);

create table delivery (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  order_id uuid not null,
  address_id uuid not null,
  zone_id uuid,
  status text not null default 'held' check (status in ('held', 'scheduled', 'cancelled', 'en_route', 'arrived', 'in_progress', 'no_show', 'completed', 'incomplete')),
  window_start timestamptz not null,
  window_end timestamptz not null,
  hold_expires_at timestamptz,
  courier_employee_id uuid,
  carrier text,
  tracking_ref text,
  proof_file_id uuid,
  return_reason text,
  cancel_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (window_end > window_start),
  check (num_nonnulls(courier_employee_id, carrier) <= 1)
);
create index on delivery (tenant_id, order_id);
create index on delivery (tenant_id, window_start, status);
select apply_tenant_policy('delivery');

create table delivery_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  delivery_id uuid not null,
  order_line_id uuid not null,
  quantity numeric(14,4) not null,
  returned_quantity numeric(14,4) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, delivery_id, order_line_id),
  check (quantity > 0 and returned_quantity between 0 and quantity)
);
select apply_tenant_policy('delivery_line');

create table delivery_zone (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  location_id uuid not null,
  name text not null,
  postal_codes text[] not null,
  fee bigint not null default 0,
  minimum_order bigint,
  currency char(3) not null,
  windows jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, location_id, name)
);
select apply_tenant_policy('delivery_zone');

alter table route_stop
  add delivery_id uuid;

alter table delivery add foreign key (tenant_id, order_id) references sales_order (tenant_id, id);
alter table delivery add foreign key (tenant_id, address_id) references customer_address (tenant_id, id);
alter table delivery add foreign key (tenant_id, zone_id) references delivery_zone (tenant_id, id);
alter table delivery add foreign key (tenant_id, courier_employee_id) references employee (tenant_id, id);
alter table delivery add foreign key (tenant_id, proof_file_id) references file_object (tenant_id, id);
alter table delivery_line add foreign key (tenant_id, delivery_id) references delivery (tenant_id, id);
alter table delivery_line add foreign key (tenant_id, order_line_id) references order_line (tenant_id, id);
alter table delivery_zone add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table route_stop add foreign key (tenant_id, delivery_id) references delivery (tenant_id, id);
alter table route_stop add check (num_nonnulls(appointment_id, delivery_id) = 1);

create table appointment_resource (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  appointment_id uuid not null,
  resource_id uuid not null,
  quantity integer not null default 1,
  is_exclusive boolean not null,
  period tstzrange not null,
  is_blocking boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, appointment_id, resource_id),
  exclude using gist (tenant_id with =, resource_id with =, period with &&) where (is_blocking and is_exclusive),
  check (quantity > 0)
);
select apply_tenant_policy('appointment_resource');

alter table appointment
  add party_size integer;

alter table appointment_resource add foreign key (tenant_id, appointment_id) references appointment (tenant_id, id);
alter table appointment_resource add foreign key (tenant_id, resource_id) references resource (tenant_id, id);

create table department (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  location_id uuid,
  parent_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('department');

create table expense (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  supplier_id uuid,
  category_id uuid not null,
  order_id uuid,
  department_id uuid,
  amount bigint not null,
  tax_amount bigint not null default 0,
  currency char(3) not null,
  incurred_on date not null,
  description text,
  receipt_file_id uuid,
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  check (amount > 0)
);
create index on expense (tenant_id, incurred_on);
select apply_tenant_policy('expense');

create table finance_category (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('income', 'expense')),
  name text not null,
  external_account_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, kind, name)
);
select apply_tenant_policy('finance_category');

create table budget (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  period_start date not null,
  period_end date not null,
  department_id uuid,
  currency char(3) not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique nulls not distinct (tenant_id, period_start, department_id)
);
select apply_tenant_policy('budget');

create table budget_line (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  budget_id uuid not null,
  category_id uuid not null,
  amount bigint not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, budget_id, category_id)
);
select apply_tenant_policy('budget_line');

create table bank_account (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  connection_id uuid,
  name text not null,
  masked_number text not null,
  currency char(3) not null,
  balance bigint,
  balance_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
select apply_tenant_policy('bank_account');

create table bank_transaction (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  account_id uuid not null,
  external_id text not null,
  booked_on date not null,
  description text not null,
  amount bigint not null,
  matched_type text check (matched_type in ('payment', 'expense', 'purchase_order', 'payout')),
  matched_id uuid,
  matched_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, account_id, external_id)
);
create index on bank_transaction (tenant_id, booked_on);
select apply_tenant_policy('bank_transaction');

alter table employee
  add department_id uuid;

alter table department add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table department add foreign key (tenant_id, parent_id) references department (tenant_id, id);
alter table expense add foreign key (tenant_id, supplier_id) references supplier (tenant_id, id);
alter table expense add foreign key (tenant_id, category_id) references finance_category (tenant_id, id);
alter table expense add foreign key (tenant_id, order_id) references sales_order (tenant_id, id);
alter table expense add foreign key (tenant_id, department_id) references department (tenant_id, id);
alter table expense add foreign key (tenant_id, receipt_file_id) references file_object (tenant_id, id);
alter table expense add foreign key (tenant_id, approved_by) references membership (tenant_id, id);
alter table budget add foreign key (tenant_id, department_id) references department (tenant_id, id);
alter table budget_line add foreign key (tenant_id, budget_id) references budget (tenant_id, id);
alter table budget_line add foreign key (tenant_id, category_id) references finance_category (tenant_id, id);
alter table bank_account add foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id);
alter table bank_transaction add foreign key (tenant_id, account_id) references bank_account (tenant_id, id);
alter table bank_transaction add foreign key (tenant_id, matched_by) references membership (tenant_id, id);
alter table employee add foreign key (tenant_id, department_id) references department (tenant_id, id);

create table segment (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  rule jsonb not null,
  size integer not null default 0,
  refreshed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('segment');

create table segment_member (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  segment_id uuid not null,
  customer_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, segment_id, customer_id)
);
create index on segment_member (tenant_id, customer_id);
select apply_tenant_policy('segment_member');

alter table consent
  add source_id uuid;

alter table segment_member add foreign key (tenant_id, segment_id) references segment (tenant_id, id);
alter table segment_member add foreign key (tenant_id, customer_id) references customer (tenant_id, id);
alter table consent add foreign key (tenant_id, source_id) references lead_source (tenant_id, id);

create table campaign (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('ads', 'email', 'sms')),
  name text not null,
  state text not null default 'draft' check (state in ('draft', 'scheduled', 'sending', 'sent', 'stopped')),
  segment_id uuid,
  content jsonb,
  test_share numeric(7,4),
  budget bigint,
  currency char(3) not null,
  starts_at timestamptz,
  ends_at timestamptz,
  approved_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create index on campaign (tenant_id, state, starts_at);
select apply_tenant_policy('campaign');

create table campaign_recipient (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  campaign_id uuid not null,
  customer_id uuid not null,
  variant text not null default 'a' check (variant in ('a', 'b')),
  sent_at timestamptz,
  outcome text not null default 'pending' check (outcome in ('pending', 'delivered', 'bounced', 'complained', 'skipped', 'failed')),
  clicked_at timestamptz,
  unsubscribed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, campaign_id, customer_id)
);
create index on campaign_recipient (tenant_id, campaign_id, outcome);
select apply_tenant_policy('campaign_recipient');

alter table campaign add foreign key (tenant_id, segment_id) references segment (tenant_id, id);
alter table campaign add foreign key (tenant_id, approved_by) references membership (tenant_id, id);
alter table campaign_recipient add foreign key (tenant_id, campaign_id) references campaign (tenant_id, id);
alter table campaign_recipient add foreign key (tenant_id, customer_id) references customer (tenant_id, id);

create table campaign_metric (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  campaign_id uuid not null,
  day date not null,
  spend bigint not null default 0,
  currency char(3) not null,
  impressions integer not null default 0,
  clicks integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, campaign_id, day)
);
select apply_tenant_policy('campaign_metric');

create table attribution (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  lead_id uuid not null,
  touch text not null check (touch in ('first', 'last')),
  source_id uuid,
  campaign_id uuid,
  utm jsonb not null default '{}',
  click_id text,
  touched_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, lead_id, touch)
);
select apply_tenant_policy('attribution');

alter table campaign
  add connection_id uuid,
  add provider_ref text,
  add daily_budget bigint;

alter table campaign_metric add foreign key (tenant_id, campaign_id) references campaign (tenant_id, id);
alter table attribution add foreign key (tenant_id, lead_id) references lead (tenant_id, id);
alter table attribution add foreign key (tenant_id, source_id) references lead_source (tenant_id, id);
alter table attribution add foreign key (tenant_id, campaign_id) references campaign (tenant_id, id);
alter table campaign add foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id);

create table survey (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  questions jsonb not null,
  enabled boolean not null default false,
  delay_hours integer not null default 2,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('survey');

create table survey_response (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  survey_id uuid not null,
  order_id uuid,
  customer_id uuid not null,
  token_hash text not null,
  sent_at timestamptz,
  score integer,
  answers jsonb,
  comment text,
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (token_hash),
  check (score between 1 and 5)
);
create unique index on survey_response (tenant_id, order_id) where order_id is not null;
select apply_tenant_policy('survey_response');

alter table survey_response add foreign key (tenant_id, survey_id) references survey (tenant_id, id);
alter table survey_response add foreign key (tenant_id, order_id) references sales_order (tenant_id, id);
alter table survey_response add foreign key (tenant_id, customer_id) references customer (tenant_id, id);

create table prediction (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  kind text not null check (kind in ('lead_win', 'customer_loss', 'next_purchase')),
  subject_type text not null,
  subject_id uuid not null,
  probability numeric(7,4) not null,
  reasons text[] not null,
  suggestion text,
  model_version text not null,
  scored_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, kind, subject_type, subject_id),
  check (probability between 0 and 1)
);
select apply_tenant_policy('prediction');

alter table lead
  add score integer,
  add close_probability numeric(7,4),
  add scored_at timestamptz;

create table shift_template (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  location_id uuid not null,
  pattern jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('shift_template');

create table shift_swap (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  shift_id uuid not null,
  from_employee_id uuid not null,
  to_employee_id uuid,
  decision text check (decision in ('approved', 'rejected')),
  decided_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create unique index on shift_swap (tenant_id, shift_id) where decision is null;
select apply_tenant_policy('shift_swap');

create table timesheet (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  employee_id uuid not null,
  period_start date not null,
  period_end date not null,
  total_minutes integer not null,
  overtime_minutes integer not null default 0,
  flags text[] not null default '{}',
  approved_by uuid,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, employee_id, period_start)
);
select apply_tenant_policy('timesheet');

alter table shift
  add template_id uuid,
  add published_at timestamptz;

alter table time_off
  add note text;

alter table time_entry
  add location_id uuid,
  add clock_in_geo point,
  add timesheet_id uuid;

alter table employee
  add cost_rate bigint,
  add currency char(3),
  add overtime_rule text;

alter table shift_template add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table shift_swap add foreign key (tenant_id, shift_id) references shift (tenant_id, id);
alter table shift_swap add foreign key (tenant_id, from_employee_id) references employee (tenant_id, id);
alter table shift_swap add foreign key (tenant_id, to_employee_id) references employee (tenant_id, id);
alter table shift_swap add foreign key (tenant_id, decided_by) references membership (tenant_id, id);
alter table timesheet add foreign key (tenant_id, employee_id) references employee (tenant_id, id);
alter table timesheet add foreign key (tenant_id, approved_by) references membership (tenant_id, id);
alter table shift add foreign key (tenant_id, template_id) references shift_template (tenant_id, id);
alter table time_entry add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table time_entry add foreign key (tenant_id, timesheet_id) references timesheet (tenant_id, id);

create table vacancy (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  title text not null,
  location_id uuid,
  description text not null,
  public_token text not null,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (public_token)
);
select apply_tenant_policy('vacancy');

create table candidate (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  vacancy_id uuid not null,
  full_name text not null,
  email text,
  phone text,
  stage text not null default 'applied',
  resume_file_id uuid,
  summary text,
  hired_employee_id uuid,
  delete_after date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create index on candidate (tenant_id, vacancy_id, stage);
select apply_tenant_policy('candidate');

alter table vacancy add foreign key (tenant_id, location_id) references location (tenant_id, id);
alter table candidate add foreign key (tenant_id, vacancy_id) references vacancy (tenant_id, id);
alter table candidate add foreign key (tenant_id, resume_file_id) references file_object (tenant_id, id);
alter table candidate add foreign key (tenant_id, hired_employee_id) references employee (tenant_id, id);

create table email_domain (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  domain text not null,
  records jsonb not null,
  verified_at timestamptz,
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
create unique index on email_domain (domain) where verified_at is not null;
create index on email_domain (domain);
select apply_tenant_policy('email_domain');

alter table tenant_domain
  add certificate_ref text,
  add distribution_ref text;

alter table tenant_branding
  add email_domain_id uuid,
  add legal_footer text;

alter table tenant_branding add foreign key (tenant_id, email_domain_id) references email_domain (tenant_id, id);

create table sso_connection (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  protocol text not null check (protocol in ('oidc', 'saml')),
  issuer text not null,
  client_id text,
  secret_ref text,
  metadata jsonb,
  email_domain text,
  email_domain_verified_at timestamptz,
  dns_token text,
  default_role_id uuid not null,
  enforced boolean not null default false,
  scim_token_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id),
  check (email_domain_verified_at is null or email_domain is not null)
);
create unique index on sso_connection (email_domain) where email_domain_verified_at is not null;

alter table auth_identity
  add tenant_id uuid references tenant (id),
  add issuer text,
  drop constraint auth_identity_provider_subject_key,
  add check ((provider in ('oidc', 'saml')) = (tenant_id is not null and issuer is not null));
create unique index on auth_identity (provider, subject) where provider not in ('oidc', 'saml');
create unique index on auth_identity (tenant_id, issuer, subject) where provider in ('oidc', 'saml');
select apply_tenant_policy('sso_connection');
create policy system_access on sso_connection to app_system using (true) with check (true);
grant select, update on sso_connection to app_system;

alter table role
  add description text;

alter table membership
  add external_id text;

alter table sso_connection add foreign key (tenant_id, default_role_id) references role (tenant_id, id);

create table tenant_placement (
  id uuid primary key,
  tenant_id uuid not null,
  tier text not null default 'shared' check (tier in ('shared', 'dedicated')),
  region text not null,
  database_key text not null,
  bucket text not null,
  kms_key_ref text not null,
  stack_ref text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id)
);
grant select, insert, update, delete on tenant_placement to app_system;

create table placement_move (
  id uuid primary key,
  tenant_id uuid not null,
  target_tier text not null check (target_tier in ('shared', 'dedicated')),
  target_region text not null,
  phase text not null default 'create' check (phase in ('create', 'copy', 'catch_up', 'verify', 'switch', 'done', 'rolled_back')),
  checks jsonb not null default '{}',
  switched_at timestamptz,
  old_copy_delete_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1
);
create unique index on placement_move (tenant_id) where phase not in ('done','rolled_back');
grant select, insert, update, delete on placement_move to app_system;

alter table tenant_placement add foreign key (tenant_id) references tenant (id);
alter table placement_move add foreign key (tenant_id) references tenant (id);

create table reconciliation_report (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  connection_id uuid not null,
  report_date date not null,
  checked integer not null,
  different integer not null,
  differences jsonb not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, connection_id, report_date)
);
select apply_tenant_policy('reconciliation_report');

alter table reconciliation_report add foreign key (tenant_id, connection_id) references integration_connection (tenant_id, id);

create table custom_tool (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  name text not null,
  description text not null,
  url text not null,
  input_schema jsonb not null,
  secret_ref text,
  requires_approval boolean not null default true,
  timeout_ms integer not null default 10000,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, name)
);
select apply_tenant_policy('custom_tool');

create table agent_test_case (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  ai_agent_id uuid not null,
  name text not null,
  messages jsonb not null,
  expectation text not null,
  last_passed boolean,
  last_run_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id),
  unique (tenant_id, ai_agent_id, name)
);
select apply_tenant_policy('agent_test_case');

alter table ai_agent
  add custom_tool_ids uuid[] not null default '{}',
  add knowledge_document_ids uuid[],
  add published_config jsonb,
  add published_at timestamptz;

alter table agent_test_case add foreign key (tenant_id, ai_agent_id) references ai_agent (tenant_id, id);

create table log_stream (
  id uuid primary key,
  tenant_id uuid not null references tenant (id),
  destination text not null check (destination in ('https', 'splunk', 'datadog')),
  url text not null,
  secret_ref text not null,
  active boolean not null default true,
  last_sent_id uuid,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  version integer not null default 1,
  unique (tenant_id, id)
);
select apply_tenant_policy('log_stream');

alter table log_stream add foreign key (tenant_id, last_sent_id) references audit_log (tenant_id, id);

alter table entitlement_override
  add contract_id uuid;

alter table contract
  add uptime_target numeric(7,4),
  add account_manager text;

alter table entitlement_override add foreign key (contract_id) references contract (id);

-- app_support reads only what an admin sees on the pages (V1-B7). Closed tables and columns hold keys, hashes, secrets,
-- stored answers, exports and the log of the company. A test fails if a company table is in neither list.
do $$
declare
  t record;
  closed_tables text[] := array['api_key', 'idempotency_record', 'audit_log', 'log_stream', 'data_export', 'sso_connection',
    'integration_connection', 'webhook_endpoint', 'bi_credential', 'custom_tool', 'workflow', 'customer_account', 'device'];
  closed_columns text[] := array['visitor_token_hash', 'token_hash', 'public_token', 'secret_ref',
    'credential_ref', 'request_hash'];
begin
  for t in select c.oid::regclass as rel, c.oid from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and c.relname <> all(closed_tables)
      and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id')
  loop
    execute format('grant select (%s) on %s to app_support',
      (select string_agg(quote_ident(a.attname), ', ') from pg_attribute a
        where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped and a.attname <> all(closed_columns)), t.rel);
  end loop;
end $$;
