CREATE TABLE "signing_rollover" (
	"algorithm" text PRIMARY KEY NOT NULL,
	"previous_id" text NOT NULL,
	"next_id" text NOT NULL,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	CONSTRAINT "rollover_algorithm" CHECK ("signing_rollover"."algorithm"='RS256' and "signing_rollover"."previous_id"<>"signing_rollover"."next_id")
);
--> statement-breakpoint
ALTER TABLE "admin_operation" ADD COLUMN "approval_role" text;--> statement-breakpoint
ALTER TABLE "admin_operation" ADD COLUMN "approval_security" integer;--> statement-breakpoint
ALTER TABLE "revocation_outbox" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "signing_rollover" ADD CONSTRAINT "signing_rollover_previous_id_jwks_id_fk" FOREIGN KEY ("previous_id") REFERENCES "public"."jwks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signing_rollover" ADD CONSTRAINT "signing_rollover_next_id_jwks_id_fk" FOREIGN KEY ("next_id") REFERENCES "public"."jwks"("id") ON DELETE no action ON UPDATE no action;