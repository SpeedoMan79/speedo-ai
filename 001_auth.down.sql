-- MANUAL ROLLBACK ONLY. The app never runs this file.
-- It deletes all accounts and sessions. Create a Neon backup branch first.
BEGIN;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;
DELETE FROM schema_migrations WHERE name = '001_auth.sql';
COMMIT;
