ALTER TABLE "admission" ADD COLUMN "started_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- Existing grants predate exchange timestamps. Use the earlier authorization
-- start when a later policy change tightens their lifetime.
UPDATE admission AS a SET started_at = t.created_at
FROM auth_transaction AS t WHERE a.transaction_id = t.id;
