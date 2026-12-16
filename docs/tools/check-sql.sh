D=../data-model
docker run -d --rm --name prorab-schema -e POSTGRES_PASSWORD=x docker.io/pgvector/pgvector:pg17 >/dev/null
for i in $(seq 60); do docker exec prorab-schema psql -h 127.0.0.1 -U postgres -c 'select 1' >/dev/null 2>&1 && break; sleep 0.5; done
P="docker exec -i prorab-schema psql -h 127.0.0.1 -U postgres -q -At"
$P -c 'create database control' ; $P -c 'create database data'
for d in control data; do echo "== $d"; $P -v ON_ERROR_STOP=1 -d $d < $D/$d.sql 2>&1 | grep -v '^$' | head -8
$P -d $d -c "select count(*)||' tables' from pg_tables where schemaname='public'" -c "select 'no RLS: '||c.relname from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attname='tenant_id' where relkind='r' and relnamespace='public'::regnamespace and not (relrowsecurity and relforcerowsecurity)" -c "select count(*)||' foreign keys' from pg_constraint where contype='f'"
done
$P -d data <<'S'
\set a '00000000-0000-0000-0000-00000000000a'
\set b '00000000-0000-0000-0000-00000000000b'
insert into tenant_ref(tenant_id,status,source_version,synced_at) values (:'a','active',1,now()),(:'b','active',1,now());
insert into employee(id,tenant_id,full_name) values (:'a',:'a','Dina'),(:'b',:'b','Omar');
insert into location(id,tenant_id,name,address,time_zone,business_hours) values (:'a',:'a','North','{}','UTC','{}');
insert into appointment(id,tenant_id,kind,starts_at,ends_at,hold_expires_at,location_id) values ('00000000-0000-0000-0000-000000000001',:'a','remote','2026-01-01 10:00Z','2026-01-01 11:00Z',now(),:'a'),('00000000-0000-0000-0000-000000000002',:'a','remote','2026-01-01 10:30Z','2026-01-01 11:30Z',now(),:'a');
insert into appointment_assignment(id,tenant_id,appointment_id,employee_id,period) values (gen_random_uuid(),:'a','00000000-0000-0000-0000-000000000001',:'a','[2026-01-01 10:00Z,2026-01-01 11:00Z)');
\echo expect overlap error:
insert into appointment_assignment(id,tenant_id,appointment_id,employee_id,period) values (gen_random_uuid(),:'a','00000000-0000-0000-0000-000000000002',:'a','[2026-01-01 10:30Z,2026-01-01 11:30Z)');
\echo expect cross-tenant key error:
insert into appointment_assignment(id,tenant_id,appointment_id,employee_id,period) values (gen_random_uuid(),:'a','00000000-0000-0000-0000-000000000002',:'b','[2026-01-01 12:00Z,2026-01-01 13:00Z)');
insert into outbox_event(id,tenant_id,event_type,entity_type,entity_id,payload) values (gen_random_uuid(),:'a','x','x',:'a','{}'),(gen_random_uuid(),:'b','x','x',:'b','{}');
set role app_runtime;
select 'runtime, no tenant, expect 0: '||count(*) from outbox_event;
set role app_relay;
select 'relay, expect 2: '||count(*) from outbox_event;
select count(*) from employee;
S
$P -d control <<'S'
\set a '00000000-0000-0000-0000-00000000000a'
\set b '00000000-0000-0000-0000-00000000000b'
set role app_control;
insert into tenant(id,slug,legal_name,industry,country,time_zone,currency) values (:'a','a','A','service','US','UTC','USD'),(:'b','b','B','service','US','UTC','USD');
insert into app_user(id,email,full_name) values (:'a','a@example.com','Anna');
insert into role(id,tenant_id,key,name) values (:'a',:'a','owner','Owner'),(:'b',:'b','owner','Owner');
insert into membership(id,tenant_id,user_id,email,role_id,is_owner) values (:'a',:'a',:'a','a@example.com',:'a',true),(:'b',:'b',:'a','a@example.com',:'b',true);
insert into control_transition(id,entity_type,entity_id,event,to_state,actor_type,event_id,occurred_at) values (gen_random_uuid(),'tenant',:'a','provisioned','active','system',gen_random_uuid(),now());
select 'sign-up by app_control works, memberships: '||count(*) from membership;
\echo expect history cannot be changed:
update control_transition set to_state='x';
set role app_runtime;
select 'runtime without tenant, expect 0 0: '||(select count(*) from tenant)||' '||(select count(*) from membership);
begin; set local app.tenant_id='00000000-0000-0000-0000-00000000000a';
select 'runtime in tenant A, expect 1 1: '||(select count(*) from tenant)||' '||(select count(*) from membership); commit;
set role app_operator;
select 'operator sees tenants, expect 2: '||count(*) from tenant;
\echo expect operator cannot read members:
select count(*) from membership;
S
docker stop prorab-schema >/dev/null
