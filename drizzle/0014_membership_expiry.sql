ALTER TABLE "membership" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "membership" ADD COLUMN "expiry_note" text;