ALTER TABLE "board_files" ALTER COLUMN "data_url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "board_files" ADD COLUMN "sha256" text;--> statement-breakpoint
ALTER TABLE "board_files" ADD COLUMN "size_bytes" integer;--> statement-breakpoint
CREATE INDEX "board_files_sha256_idx" ON "board_files" USING btree ("sha256");