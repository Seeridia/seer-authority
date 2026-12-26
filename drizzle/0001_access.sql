CREATE TABLE "admission" (
	"id" text PRIMARY KEY NOT NULL,
	"transaction_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	CONSTRAINT "admission_transaction_id_unique" UNIQUE("transaction_id")
);
--> statement-breakpoint
CREATE TABLE "browser_step" (
	"id" text PRIMARY KEY NOT NULL,
	"key_hash" text NOT NULL,
	"claimed" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "browser_step_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "client_policy" (
	"client_id" text PRIMARY KEY NOT NULL,
	"purpose" text NOT NULL,
	"required_group" text,
	"version" integer DEFAULT 1 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	CONSTRAINT "purpose_and_group" CHECK (("client_policy"."purpose" = 'reader' AND "client_policy"."required_group" IS NULL)
    OR ("client_policy"."purpose" IN ('admin','legacy_admin') AND length(coalesce("client_policy"."required_group",'')) > 0))
);
--> statement-breakpoint
CREATE TABLE "factor_counter" (
	"factor_id" text PRIMARY KEY NOT NULL,
	"last_step" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "grant_version" (
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "grant_version_user_id_client_id_pk" PRIMARY KEY("user_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "membership" (
	"user_id" text NOT NULL,
	"group_key" text NOT NULL,
	CONSTRAINT "membership_user_id_group_key_pk" PRIMARY KEY("user_id","group_key")
);
--> statement-breakpoint
CREATE TABLE "auth_transaction" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	"session_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"nonce_hash" text NOT NULL,
	"security_version" integer NOT NULL,
	"policy_version" integer NOT NULL,
	"grant_version" integer NOT NULL,
	"state" text NOT NULL,
	"verified_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "access_principal" (
	"user_id" text PRIMARY KEY NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL,
	"security_version" integer DEFAULT 1 NOT NULL,
	"challenge_failures" integer DEFAULT 0 NOT NULL,
	"retry_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "service_binding" (
	"key_hash" text PRIMARY KEY NOT NULL,
	"client_id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"disabled" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "admission" ADD CONSTRAINT "admission_transaction_id_auth_transaction_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."auth_transaction"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_policy" ADD CONSTRAINT "client_policy_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "factor_counter" ADD CONSTRAINT "factor_counter_factor_id_two_factor_id_fk" FOREIGN KEY ("factor_id") REFERENCES "public"."two_factor"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grant_version" ADD CONSTRAINT "grant_version_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "grant_version" ADD CONSTRAINT "grant_version_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership" ADD CONSTRAINT "membership_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_transaction" ADD CONSTRAINT "auth_transaction_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auth_transaction" ADD CONSTRAINT "auth_transaction_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "access_principal" ADD CONSTRAINT "access_principal_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_binding" ADD CONSTRAINT "service_binding_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admission_expiry" ON "admission" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "browser_step_expiry" ON "browser_step" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "request_nonce" ON "auth_transaction" USING btree ("client_id","nonce_hash");--> statement-breakpoint
CREATE INDEX "transaction_session" ON "auth_transaction" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "transaction_owner" ON "auth_transaction" USING btree ("user_id","client_id");--> statement-breakpoint
CREATE INDEX "transaction_expiry" ON "auth_transaction" USING btree ("expires_at");