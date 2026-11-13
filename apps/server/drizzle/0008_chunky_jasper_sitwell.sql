CREATE TABLE "board_chat_messages" (
	"id" text NOT NULL,
	"board_id" uuid NOT NULL,
	"body" text NOT NULL,
	"author_id" text NOT NULL,
	"author_name" text NOT NULL,
	"author_kind" text DEFAULT 'human' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_chat_messages_board_id_id_pk" PRIMARY KEY("board_id","id")
);
--> statement-breakpoint
CREATE TABLE "board_comments" (
	"id" text NOT NULL,
	"board_id" uuid NOT NULL,
	"parent_id" text,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"body" text NOT NULL,
	"author_id" text NOT NULL,
	"author_name" text NOT NULL,
	"author_kind" text DEFAULT 'human' NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "board_comments_board_id_id_pk" PRIMARY KEY("board_id","id")
);
--> statement-breakpoint
ALTER TABLE "board_chat_messages" ADD CONSTRAINT "board_chat_messages_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "board_comments" ADD CONSTRAINT "board_comments_board_id_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "board_chat_board_created_idx" ON "board_chat_messages" USING btree ("board_id","created_at");--> statement-breakpoint
CREATE INDEX "board_comments_board_created_idx" ON "board_comments" USING btree ("board_id","created_at");