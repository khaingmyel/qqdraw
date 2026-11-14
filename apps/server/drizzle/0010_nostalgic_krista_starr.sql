ALTER TABLE "boards" ALTER COLUMN "visibility" SET DEFAULT 'private';--> statement-breakpoint
ALTER TABLE "platform_settings" ALTER COLUMN "default_board_visibility" SET DEFAULT 'private';