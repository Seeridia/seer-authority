CREATE TABLE "management_request" (
	"id" text PRIMARY KEY NOT NULL,
	"token_id" text NOT NULL,
	"token_version" integer NOT NULL,
	"key_hash" text NOT NULL,
	"input_hash" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"action" text NOT NULL,
	"target" text NOT NULL,
	"source" text NOT NULL,
	"version" integer,
	"body" jsonb,
	"state" text NOT NULL,
	"result" jsonb,
	"status" integer,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "personal_token" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"name" text NOT NULL,
	"digest" text,
	"suffix" text NOT NULL,
	"previous_digest" text,
	"previous_until" timestamp with time zone,
	"role_revision" text NOT NULL,
	"security_version" integer NOT NULL,
	"edit_version" integer DEFAULT 1 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"mode" text NOT NULL,
	"scopes" jsonb NOT NULL,
	"apps" jsonb,
	"networks" jsonb NOT NULL,
	"state" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	CONSTRAINT "personal_token_digest_unique" UNIQUE("digest"),
	CONSTRAINT "personal_token_previous_digest_unique" UNIQUE("previous_digest")
);
--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "token_id" text;--> statement-breakpoint
ALTER TABLE "audit_event" ADD COLUMN "source" text;--> statement-breakpoint
ALTER TABLE "management_request" ADD CONSTRAINT "management_request_token_id_personal_token_id_fk" FOREIGN KEY ("token_id") REFERENCES "public"."personal_token"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_token" ADD CONSTRAINT "personal_token_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "management_key" ON "management_request" USING btree ("token_id","key_hash");--> statement-breakpoint
CREATE INDEX "management_pending" ON "management_request" USING btree ("token_id","state","expires_at");--> statement-breakpoint
CREATE INDEX "personal_token_owner" ON "personal_token" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "event_token" ON "audit_event" USING btree ("token_id","at");--> statement-breakpoint
ALTER TABLE "management_request" ADD CONSTRAINT "management_request_result" CHECK (("management_request"."state" in ('pending','denied') and "management_request"."status" is null and "management_request"."result" is null) or ("management_request"."state"='done' and "management_request"."status" is not null and "management_request"."status" between 200 and 299 and "management_request"."result" is not null and ("management_request"."result"->>'operationId') is not distinct from "management_request"."id" and "management_request"."body" is null));
