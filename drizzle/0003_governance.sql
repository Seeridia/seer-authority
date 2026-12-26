CREATE TABLE "admin_session" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"session_id" text NOT NULL,
	"role_revision" text NOT NULL,
	"security_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_active" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "admin_session_session_id_unique" UNIQUE("session_id")
);
--> statement-breakpoint
CREATE TABLE "audit_event" (
	"id" text PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"request_id" text NOT NULL,
	"actor" text,
	"target" text,
	"action" text NOT NULL,
	"decision" text NOT NULL,
	"reason" text NOT NULL,
	"operation_id" text
);
--> statement-breakpoint
CREATE TABLE "access_group" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "admin_operation" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"scope" text NOT NULL,
	"key_hash" text NOT NULL,
	"input_hash" text NOT NULL,
	"action" text NOT NULL,
	"target" text NOT NULL,
	"target_version" integer,
	"state" text NOT NULL,
	"challenge" text,
	"proved_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"status" integer,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_operation_challenge_unique" UNIQUE("challenge")
);
--> statement-breakpoint
CREATE TABLE "revocation_outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"access_id" text NOT NULL,
	"client_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"state" text DEFAULT 'ready' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"lease" text,
	"due" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "authority_admin" ADD COLUMN "revision" text DEFAULT gen_random_uuid()::text NOT NULL;--> statement-breakpoint
ALTER TABLE "client_policy" ADD COLUMN "application" text;--> statement-breakpoint
ALTER TABLE "client_policy" ADD COLUMN "requires_private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "client_policy" ADD COLUMN "delivery" text DEFAULT 'external' NOT NULL;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "assigned_by" text;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "assigned_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "access_principal" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_session" ADD CONSTRAINT "admin_session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_session" ADD CONSTRAINT "admin_session_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_operation" ADD CONSTRAINT "admin_operation_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_session_owner" ON "admin_session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "event_chronology" ON "audit_event" USING btree ("at","id");--> statement-breakpoint
CREATE INDEX "event_target" ON "audit_event" USING btree ("target","at");--> statement-breakpoint
CREATE INDEX "event_actor" ON "audit_event" USING btree ("actor","at");--> statement-breakpoint
CREATE INDEX "event_kind" ON "audit_event" USING btree ("action","decision","at");--> statement-breakpoint
CREATE UNIQUE INDEX "command_key" ON "admin_operation" USING btree ("user_id","key_hash");--> statement-breakpoint
CREATE INDEX "operation_by_state" ON "admin_operation" USING btree ("state","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "notice_once" ON "revocation_outbox" USING btree ("access_id","client_id");--> statement-breakpoint
CREATE INDEX "notice_ready" ON "revocation_outbox" USING btree ("client_id","state","due");--> statement-breakpoint
ALTER TABLE "client_policy" ADD CONSTRAINT "client_policy_application_unique" UNIQUE("application");--> statement-breakpoint
INSERT INTO "access_group" ("key", "name")
SELECT group_key, group_key FROM membership
UNION SELECT required_group, required_group FROM client_policy WHERE required_group IS NOT NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint
CREATE FUNCTION seer_enqueue_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO revocation_outbox(id, access_id, client_id)
    SELECT gen_random_uuid()::text, id, NEW.client_id FROM admission
    WHERE transaction_id = NEW.id AND released_at IS NULL AND expires_at > now()
    ON CONFLICT DO NOTHING;
  UPDATE admission SET released_at = now() WHERE transaction_id = NEW.id AND released_at IS NULL;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER seer_revoke AFTER UPDATE OF state ON auth_transaction
  FOR EACH ROW WHEN (OLD.state = 'admitted' AND NEW.state = 'revoked')
  EXECUTE FUNCTION seer_enqueue_revocation();
--> statement-breakpoint
CREATE FUNCTION seer_retire_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE auth_transaction SET state = 'revoked'
    WHERE session_id = OLD.id AND state NOT IN ('denied', 'revoked');
  RETURN OLD;
END $$;
--> statement-breakpoint
CREATE TRIGGER seer_session_removed AFTER DELETE ON session
  FOR EACH ROW EXECUTE FUNCTION seer_retire_session();
--> statement-breakpoint
CREATE FUNCTION seer_immutable_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit history is append only';
END $$;
--> statement-breakpoint
CREATE TRIGGER seer_audit_history BEFORE DELETE OR UPDATE ON audit_event
  FOR EACH STATEMENT EXECUTE FUNCTION seer_immutable_audit();
