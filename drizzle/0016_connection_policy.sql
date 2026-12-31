-- Check the legacy snapshot before creating any new objects. Exclusive
-- writes to these tables wait until the transaction commits. Never log an
-- upstream subject, email, credential or local user identifier.
LOCK TABLE "user", "account" IN SHARE ROW EXCLUSIVE MODE;
--> statement-breakpoint
DO $$
DECLARE
  bindings bigint;
  duplicates bigint;
  invalid bigint;
  placeholders bigint;
BEGIN
  WITH external AS (
    SELECT a.provider_id, a.account_id, a.user_id, u.id AS owner,
           count(*) OVER (PARTITION BY a.provider_id, a.account_id) AS owners,
           count(*) OVER (PARTITION BY a.provider_id, a.user_id) AS identities
    FROM account a LEFT JOIN "user" u ON u.id = a.user_id
    WHERE a.provider_id = 'github' OR a.provider_id LIKE 'oidc:%' OR a.provider_id LIKE 'qq:%'
  )
  SELECT count(*), count(*) FILTER (WHERE owners > 1 OR identities > 1),
         count(*) FILTER (WHERE owner IS NULL OR
           CASE WHEN provider_id = 'github' THEN account_id !~ '^[1-9][0-9]{0,19}$'
           ELSE provider_id !~ '^(oidc|qq):[a-zA-Z0-9_-]{43}$' OR
                length(account_id) NOT BETWEEN 1 AND 255 OR account_id ~ '[[:cntrl:]]' END)
  INTO bindings, duplicates, invalid FROM external;
  SELECT count(*) INTO placeholders FROM "user" u
    WHERE lower(u.email) LIKE '%@github.seer.invalid'
      AND (u.email_verified OR u.email <> u.id || '@github.seer.invalid'
        OR NOT EXISTS (SELECT FROM account a WHERE a.user_id = u.id AND a.provider_id = 'github'));
  IF duplicates + invalid + placeholders > 0 THEN
    RAISE EXCEPTION '0016 bindings=% duplicates=% invalid=% placeholders=% ref=%',
      bindings, duplicates, invalid, placeholders, gen_random_uuid() USING ERRCODE = 'P0016';
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE "connection_policy" (
	"id" text PRIMARY KEY NOT NULL,
	"enabled" boolean NOT NULL,
	"clients" text[],
	"disabled_clients" text[] NOT NULL,
	"version" integer NOT NULL,
	"generation" integer NOT NULL,
	"configuration" text NOT NULL,
	"emergency" boolean DEFAULT false NOT NULL,
	CONSTRAINT "connection_id" CHECK ("connection_policy"."id" ~ '^[a-z][a-z0-9-]{0,31}$'),
	CONSTRAINT "connection_version" CHECK ("connection_policy"."version" > 1),
	CONSTRAINT "connection_generation" CHECK ("connection_policy"."generation" between 1 and "connection_policy"."version"),
	CONSTRAINT "connection_emergency" CHECK (not ("connection_policy"."enabled" and "connection_policy"."emergency"))
);
--> statement-breakpoint
CREATE TABLE "login_source" (
	"session_id" text PRIMARY KEY NOT NULL,
	"method" text NOT NULL,
	"account_id" text,
	"version" text,
	CONSTRAINT "login_method" CHECK ("login_source"."method" ~ '^[a-z][a-z0-9-]{0,31}$'),
	CONSTRAINT "login_binding" CHECK (case when "login_source"."method" in ('password', 'passkey', 'email')
        then "login_source"."account_id" is null and "login_source"."version" is null
        else "login_source"."account_id" is not null and "login_source"."version" is not null end)
);
--> statement-breakpoint
ALTER TABLE "auth_transaction" ADD COLUMN "connection_version" text;--> statement-breakpoint
ALTER TABLE "login_source" ADD CONSTRAINT "login_source_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "login_source_method" ON "login_source" USING btree ("method");
--> statement-breakpoint
-- Keep Better Auth's generated schema intact. GitHub has equivalent indexes
-- from 0002. Other issuers can legitimately return the same subject.
CREATE UNIQUE INDEX "external_subject" ON "account" ("provider_id", "account_id")
  WHERE "provider_id" LIKE 'oidc:%' OR "provider_id" LIKE 'qq:%';
--> statement-breakpoint
CREATE UNIQUE INDEX "external_member" ON "account" ("provider_id", "user_id")
  WHERE "provider_id" LIKE 'oidc:%' OR "provider_id" LIKE 'qq:%';
