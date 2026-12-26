ALTER TABLE "client_policy" DROP CONSTRAINT "client_policy_application_unique";--> statement-breakpoint
ALTER TABLE "client_policy" DROP CONSTRAINT "purpose_and_group";--> statement-breakpoint
ALTER TABLE "client_policy" ADD COLUMN "environment" text DEFAULT 'production' NOT NULL;--> statement-breakpoint
ALTER TABLE "client_policy" ADD COLUMN "listed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "client_policy" ADD COLUMN "registration" text;--> statement-breakpoint
CREATE INDEX "client_environment" ON "client_policy" USING btree ("application","environment");--> statement-breakpoint
-- Every legacy group-protected purpose remains strict. It still needs
-- an explicit manifest to match the client before the provider accepts it.
UPDATE "client_policy" SET "purpose" = 'admin'
  WHERE "purpose" NOT IN ('reader', 'admin') AND length(coalesce("required_group",'')) > 0;
--> statement-breakpoint
ALTER TABLE "client_policy" ADD CONSTRAINT "purpose_and_group" CHECK (("client_policy"."purpose" = 'reader' AND "client_policy"."required_group" IS NULL)
    OR ("client_policy"."purpose" = 'admin' AND length(coalesce("client_policy"."required_group",'')) > 0));