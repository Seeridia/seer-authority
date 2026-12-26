ALTER TABLE "audit_event" ADD COLUMN "resource" text;--> statement-breakpoint
ALTER TABLE "client_policy" ADD COLUMN "revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "revocation_outbox" ADD COLUMN "operation_id" text;--> statement-breakpoint
CREATE INDEX "notice_operation" ON "revocation_outbox" USING btree ("operation_id");--> statement-breakpoint
UPDATE client_policy SET revision = version;
--> statement-breakpoint
-- Editing a pending hand-off must conflict with a stale admin form, while
-- the admission policy remains unchanged until the new pair is activated.
CREATE FUNCTION seer_client_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER seer_client_changed BEFORE UPDATE ON client_policy
  FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*)
  EXECUTE FUNCTION seer_client_revision();
--> statement-breakpoint
-- Only the command transaction sets this local value. Protocol sign-out,
-- background expiry and other callers intentionally have no admin operation.
CREATE OR REPLACE FUNCTION seer_enqueue_revocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO revocation_outbox(id, access_id, client_id, operation_id)
    SELECT gen_random_uuid()::text, id, NEW.client_id, nullif(current_setting('seer.operation_id',true),'')
    FROM admission WHERE transaction_id = NEW.id AND released_at IS NULL AND expires_at > now()
    ON CONFLICT DO NOTHING;
  UPDATE admission SET released_at = now() WHERE transaction_id = NEW.id AND released_at IS NULL;
  RETURN NEW;
END $$;
