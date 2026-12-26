-- Only the official postgres entrypoint runs this, against a fresh volume.
BEGIN;
SET LOCAL log_min_error_statement = 'panic';
SET LOCAL log_statement = 'none';
DO $roles$
DECLARE
  role_name text;
  secret text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['migrate','web','keys','operator','mail','backup'] LOOP
    secret := pg_read_file('/run/seed/db/' || role_name);
    IF secret !~ '^[A-Za-z0-9_-]{48}$' THEN
      RAISE EXCEPTION 'Invalid database provisioning material';
    END IF;
    EXECUTE format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
                   'seer_' || role_name, secret);
  END LOOP;
END
$roles$;
REVOKE ALL ON DATABASE authority, postgres, template1 FROM PUBLIC;
ALTER DATABASE authority OWNER TO seer_migrate;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
COMMIT;
