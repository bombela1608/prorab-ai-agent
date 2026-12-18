#!/usr/bin/env bash
# Loads data-model/schema.sql into PostgreSQL in Docker and tests its rules. Exits with 1 if a rule does not hold.
set -euo pipefail
cd "$(dirname "$0")"
NAME="prorab-schema-$$"
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=x docker.io/pgvector/pgvector:pg17 >/dev/null
trap 'docker stop "$NAME" >/dev/null' EXIT
P=(docker exec -i "$NAME" psql -h 127.0.0.1 -U postgres -q -At -v ON_ERROR_STOP=1)
for _ in $(seq 60); do "${P[@]}" -c 'select 1' >/dev/null 2>&1 && break; sleep 0.5; done
"${P[@]}" < ../data-model/schema.sql >/dev/null
echo "tables: $("${P[@]}" -c "select count(*) from pg_tables where schemaname='public'")"

A=00000000-0000-0000-0000-00000000000a
B=00000000-0000-0000-0000-00000000000b
V1=00000000-0000-0000-0000-000000000001
V2=00000000-0000-0000-0000-000000000002
bad=0
expect() { # name, expected value, SQL
  local got; got=$("${P[@]}" -c "$3" 2>&1 | tail -1) || true
  if [ "$got" = "$2" ]; then echo "ok: $1"; else echo "FAILED: $1. Expected $2, got: $got"; bad=1; fi
}
refuse() { # name, SQLSTATE, SQL
  local got; got=$("${P[@]}" -v VERBOSITY=sqlstate -c "$3" 2>&1) || true
  if [[ "$got" == *"$2"* ]]; then echo "ok: $1"; else echo "FAILED: $1. Expected error $2, got: $got"; bad=1; fi
}

"${P[@]}" <<S
insert into tenant(id,slug,legal_name,industry,country,time_zone,currency) values ('$A','a','A','other','US','UTC','USD'),('$B','b','B','other','US','UTC','USD');
insert into employee(id,tenant_id,full_name) values ('$A','$A','Dina'),('$B','$B','Omar');
insert into location(id,tenant_id,name,address,time_zone,business_hours) values ('$A','$A','North','{}','UTC','{}');
insert into appointment(id,tenant_id,kind,starts_at,ends_at,hold_expires_at,location_id) values
  ('$V1','$A','remote','2026-01-01 10:00Z','2026-01-01 11:00Z',now(),'$A'),
  ('$V2','$A','remote','2026-01-01 10:30Z','2026-01-01 11:30Z',now(),'$A');
insert into appointment_assignment(id,tenant_id,appointment_id,employee_id,period) values (gen_random_uuid(),'$A','$V1','$A','[2026-01-01 10:00Z,2026-01-01 11:00Z)');
S
refuse "two visits of one employee at one time" 23P01 "insert into appointment_assignment(id,tenant_id,appointment_id,employee_id,period) values (gen_random_uuid(),'$A','$V2','$A','[2026-01-01 10:30Z,2026-01-01 11:30Z)')"
refuse "a reference to a record of another company" 23503 "insert into appointment_assignment(id,tenant_id,appointment_id,employee_id,period) values (gen_random_uuid(),'$A','$V2','$B','[2026-01-01 12:00Z,2026-01-01 13:00Z)')"
expect "app_runtime without a company sees nothing" 0 "set role app_runtime; select count(*) from employee"
expect "app_runtime sees only its company" 1 "set role app_runtime; set app.tenant_id='$A'; select count(*) from employee"
expect "app_operator sees the companies" 2 "set role app_operator; select count(*) from tenant"
refuse "app_operator reads employees" 42501 "set role app_operator; select count(*) from employee"
refuse "app_system reads employees" 42501 "set role app_system; select count(*) from employee"
"${P[@]}" -c "insert into app_user(id,email,full_name,is_operator) values ('$V1','op1@x','Op 1',true),('$V2','op2@x','Op 2',true)"
refuse "an emergency access approved by nobody" 23514 "insert into support_access_grant(id,tenant_id,requested_by,is_emergency,reason,approved_at,expires_at) values (gen_random_uuid(),'$A','$V1',true,'x',now(),now() + interval '1 hour')"
refuse "an emergency access longer than 2 hours" 23514 "insert into support_access_grant(id,tenant_id,requested_by,is_emergency,approved_by_operator,reason,approved_at,expires_at) values (gen_random_uuid(),'$A','$V1',true,'$V2','x',now(),now() + interval '3 hours')"
"${P[@]}" -c "insert into role(id,tenant_id,key,name) values ('$A','$A','admin','Admin')"
refuse "a membership for an operator" 23514 "insert into membership(id,tenant_id,user_id,email,role_id) values (gen_random_uuid(),'$A','$V1','op1@x','$A')"
refuse "app_support reads api keys" 42501 "set role app_support; select count(*) from api_key"
"${P[@]}" -c "insert into audit_log(id,tenant_id,actor_type,action,created_at) values ('$V1','$A','system','x',now()),('$V2','$A','system','x',now() - interval '3 years')"
expect "the cleaning deletes only audit entries older than 2 years" 1 "set role app_runtime; set app.tenant_id='$A'; with d as (delete from audit_log returning 1) select count(*) from d"
D=00000000-0000-0000-0000-00000000000d
"${P[@]}" -c "insert into tenant(id,slug,legal_name,industry,country,time_zone,currency,is_demo) values ('$D','demo','Demo','other','US','UTC','USD',true); insert into employee(id,tenant_id,full_name) values ('$D','$D','Anna')"
expect "app_demo reads the demo company" 1 "set role app_demo; set app.tenant_id='$D'; select count(*) from employee"
expect "app_demo reads nothing of a real company" 0 "set role app_demo; set app.tenant_id='$A'; select count(*) from employee"
refuse "app_demo changes the demo company" 42501 "set role app_demo; set app.tenant_id='$D'; update employee set full_name='x'"
expect "app_purge deletes nothing of the current demo copy" 0 "set role app_purge; set app.tenant_id='$D'; with d as (delete from employee returning 1) select count(*) from d"
"${P[@]}" -c "update tenant set slug='demo-old-20261218' where id='$D'"
expect "app_purge deletes an old demo copy" 1 "set role app_purge; set app.tenant_id='$D'; with d as (delete from employee returning 1) select count(*) from d"
exit $bad
