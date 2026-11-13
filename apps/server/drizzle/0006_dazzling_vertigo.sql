CREATE TABLE "platform_ai_whitelist" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"added_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "platform_settings" (
	"id" text PRIMARY KEY DEFAULT 'global' NOT NULL,
	"ai_enabled" boolean DEFAULT true NOT NULL,
	"ai_access" text DEFAULT 'everyone' NOT NULL,
	"default_board_visibility" text DEFAULT 'public' NOT NULL,
	"max_boards_per_account" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_settings_ai_access_check" CHECK ("platform_settings"."ai_access" in ('everyone', 'whitelist')),
	CONSTRAINT "platform_settings_visibility_check" CHECK ("platform_settings"."default_board_visibility" in ('public', 'private')),
	CONSTRAINT "platform_settings_max_boards_check" CHECK ("platform_settings"."max_boards_per_account" >= 0)
);
--> statement-breakpoint
ALTER TABLE "platform_ai_whitelist" ADD CONSTRAINT "platform_ai_whitelist_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_ai_whitelist" ADD CONSTRAINT "platform_ai_whitelist_added_by_platform_admins_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."platform_admins"("id") ON DELETE set null ON UPDATE no action;