CREATE TABLE "portal_event" (
	"request_id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"device" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "portal_favorite" (
	"user_id" text NOT NULL,
	"client_id" text NOT NULL,
	CONSTRAINT "portal_favorite_user_id_client_id_pk" PRIMARY KEY("user_id","client_id")
);
--> statement-breakpoint
CREATE TABLE "portal_preference" (
	"user_id" text PRIMARY KEY NOT NULL,
	"avatar" text,
	"login_alerts" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
ALTER TABLE "portal_event" ADD CONSTRAINT "portal_event_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_favorite" ADD CONSTRAINT "portal_favorite_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_favorite" ADD CONSTRAINT "portal_favorite_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client"("client_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "portal_preference" ADD CONSTRAINT "portal_preference_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;