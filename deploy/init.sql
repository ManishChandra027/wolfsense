-- Fresh PostgreSQL 18 volume only. The bootstrap administrator owns the database.
\getenv runtime APP_DB_USER
\getenv runtime_password APP_DB_PASSWORD
\getenv migration_password MIGRATION_PASSWORD
BEGIN;
CREATE ROLE :"runtime" LOGIN PASSWORD :'runtime_password';
CREATE ROLE wolf_migrator LOGIN PASSWORD :'migration_password';
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"DBNAME" TO wolf_migrator, :"runtime";
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE, CREATE ON SCHEMA public TO wolf_migrator;
GRANT USAGE ON SCHEMA public TO :"runtime";
CREATE SCHEMA wolf_ledger AUTHORIZATION wolf_migrator;
ALTER DEFAULT PRIVILEGES FOR ROLE wolf_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"runtime";
ALTER DEFAULT PRIVILEGES FOR ROLE wolf_migrator IN SCHEMA public
  GRANT USAGE ON SEQUENCES TO :"runtime";
COMMIT;
