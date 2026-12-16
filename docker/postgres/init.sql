-- Runs once, when the local database is created. Online AWS CDK makes the same login with a secret password.
-- The application connects as prorab_app. It belongs to app_runtime and app_system but inherits no rights,
-- so a query outside withTenant and asSystem fails. Migrations connect as the owner, prorab.
CREATE ROLE app_runtime NOLOGIN;
CREATE ROLE app_system NOLOGIN;
CREATE ROLE prorab_app LOGIN PASSWORD 'prorab_app' NOINHERIT IN ROLE app_runtime, app_system;
