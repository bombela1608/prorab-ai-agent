-- Runs once, when the local database is created. Online AWS CDK makes the same login with a secret password.
-- The application connects as prorab_app. It belongs to app_runtime, app_system and app_demo but inherits no rights,
-- so a query outside withTenant and asSystem fails. Migrations connect as the owner, prorab.
CREATE ROLE app_runtime NOLOGIN;
CREATE ROLE app_system NOLOGIN;
CREATE ROLE app_purge NOLOGIN;
CREATE ROLE app_demo NOLOGIN;
CREATE ROLE prorab_app LOGIN PASSWORD 'prorab_app' NOINHERIT IN ROLE app_runtime, app_system, app_demo;
-- The purge job connects as prorab_purge: it may only delete rows of a company in `purging` (docs/multi-tenancy.md).
CREATE ROLE prorab_purge LOGIN PASSWORD 'prorab_purge' NOINHERIT IN ROLE app_purge;
