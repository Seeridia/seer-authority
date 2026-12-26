CREATE TABLE "access_tests" (
	"key" text PRIMARY KEY NOT NULL,
	"version" integer NOT NULL,
	"cases" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "published_access" (
	"version" integer PRIMARY KEY NOT NULL,
	"document" jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL
);
