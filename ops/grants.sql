\set ON_ERROR_STOP on
-- Apply by the owner, once after migrations, never on Web startup.
BEGIN;
-- A routine grant rollout must never enable a recovery database by accident.
\if :{?reviewed_restore}
\else
  \set reviewed_restore ''
\endif
SELECT CASE WHEN datname ~ '^seer_restore_' OR shobj_description(oid,'pg_database')='seer-quarantined'
  THEN coalesce(shobj_description(oid,'pg_database')='seer-quarantined' AND :'reviewed_restore'=datname, false)
  ELSE true END AS permitted FROM pg_database WHERE datname=current_database() \gset
\if :permitted
\else
  DO $$ BEGIN RAISE EXCEPTION 'recovery still isolated'; END $$;
\endif
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
-- Reconcile privileges after upgrades as well as fresh installations.
REVOKE ALL ON ALL TABLES IN SCHEMA public, drizzle
  FROM seer_web, seer_mail, seer_backup, seer_operator, seer_keys;
GRANT CONNECT ON DATABASE :"DBNAME" TO seer_web, seer_mail, seer_backup, seer_operator, seer_keys;
GRANT USAGE ON SCHEMA public TO seer_web, seer_mail, seer_backup, seer_operator, seer_keys;
GRANT USAGE ON SCHEMA drizzle TO seer_backup;
GRANT SELECT ON ALL TABLES IN SCHEMA drizzle, public TO seer_backup;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA drizzle, public TO seer_backup;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  account, session, verification, two_factor, passkey, "user", oauth_access_token,
  oauth_refresh_token, oauth_consent, oauth_client_assertion, identity_attempt,
  browser_step, factor_counter, membership, admin_session, access_group
TO seer_web;
GRANT SELECT, INSERT, UPDATE ON
  oauth_client, client_policy, access_principal, grant_version, auth_transaction,
  admission, admin_operation, revocation_outbox, mail_job
TO seer_web;
GRANT SELECT, INSERT ON login_source TO seer_web;
GRANT SELECT, INSERT, UPDATE ON connection_policy TO seer_web;
GRANT SELECT ON oauth_resource, oauth_client_resource, service_binding, jwks TO seer_web;
GRANT UPDATE (disabled) ON service_binding TO seer_web;
GRANT SELECT, INSERT ON audit_event, published_access TO seer_web;
GRANT SELECT, INSERT, UPDATE ON access_tests TO seer_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON portal_preference, portal_favorite, portal_event TO seer_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON security_key, verification_preference TO seer_web;
GRANT SELECT, UPDATE ON verification_settings TO seer_web;
GRANT DELETE ON oauth_client TO seer_web;
GRANT SELECT, INSERT, UPDATE ON personal_token, management_request TO seer_web;
GRANT UPDATE (body) ON management_request TO seer_operator;
GRANT SELECT, DELETE ON management_request TO seer_operator;
GRANT SELECT, INSERT, DELETE ON authority_admin TO seer_web;
GRANT UPDATE (created_at) ON authority_admin TO seer_web;

-- The console manages subsequent administrators. The first grant is offline.
CREATE OR REPLACE FUNCTION seer_guard_first_admin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'seer_web' AND NOT EXISTS (SELECT FROM public.authority_admin) THEN
    RAISE EXCEPTION 'First administrator requires offline bootstrap' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER seer_first_admin BEFORE INSERT ON authority_admin
  FOR EACH ROW EXECUTE FUNCTION seer_guard_first_admin();

GRANT SELECT (id, identifier) ON verification TO seer_mail;
GRANT SELECT, UPDATE (payload, status, expires_at) ON mail_job TO seer_mail;
GRANT SELECT, INSERT, UPDATE, DELETE ON jwks, signing_rollover TO seer_keys;
GRANT INSERT ON audit_event TO seer_keys;
GRANT SELECT (action) ON audit_event TO seer_keys;

-- Operator access covers offline proof, credential delivery and bounded maintenance.
-- SELECT FOR UPDATE/SHARE needs UPDATE on at least one column of each locked table.
GRANT SELECT ON "user", account, authority_admin, access_principal, oauth_client, client_policy,
  service_binding, two_factor, factor_counter, oauth_consent, admission TO seer_operator;
GRANT UPDATE (updated_at) ON account, "user" TO seer_operator;
-- bootstrapAdmin serializes the first issue with a SHARE ROW EXCLUSIVE table lock.
GRANT UPDATE ON authority_admin TO seer_operator;
GRANT UPDATE (challenge_failures, retry_at) ON access_principal TO seer_operator;
GRANT UPDATE ON oauth_client, client_policy, two_factor, factor_counter, service_binding, admission
  TO seer_operator;
GRANT SELECT, UPDATE, DELETE ON
  verification, session, oauth_access_token, oauth_client_assertion, browser_step, identity_attempt,
  auth_transaction, admin_session, mail_job, revocation_outbox, admin_operation
TO seer_operator;
GRANT DELETE ON oauth_consent TO seer_operator;
GRANT INSERT ON verification, session, factor_counter, authority_admin, revocation_outbox,
  service_binding, audit_event TO seer_operator;
COMMIT;
