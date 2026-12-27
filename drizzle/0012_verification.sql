CREATE TABLE "security_key" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "credential_id" text NOT NULL UNIQUE,
  "public_key" text NOT NULL,
  "counter" bigint NOT NULL,
  "user_handle" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "security_key_counter" CHECK ("counter" BETWEEN 0 AND 4294967295)
);--> statement-breakpoint
CREATE INDEX "security_key_owner" ON "security_key" ("user_id");--> statement-breakpoint
CREATE TABLE "verification_preference" (
  "user_id" text PRIMARY KEY NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "method" text NOT NULL,
  CONSTRAINT "verification_preference_method" CHECK ("method" IN ('OTP', 'SecurityKey'))
);--> statement-breakpoint
CREATE TABLE "verification_settings" (
  "id" integer PRIMARY KEY NOT NULL,
  "platform_default" text NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  CONSTRAINT "verification_settings_singleton" CHECK ("id" = 1),
  CONSTRAINT "verification_settings_method" CHECK ("platform_default" IN ('OTP', 'SecurityKey'))
);--> statement-breakpoint
INSERT INTO "verification_settings" ("id", "platform_default") VALUES (1, 'OTP');
