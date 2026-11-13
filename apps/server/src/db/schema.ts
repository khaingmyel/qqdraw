import type { SceneElement } from "@qqdraw/shared";
import {
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const boards = pgTable("boards", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull().default("Untitled board"),
  /**
   * Full element list, tombstones included. Excalidraw needs the tombstones to
   * converge with clients that still hold a stale copy of a deleted element.
   */
  elements: jsonb("elements").$type<SceneElement[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const boardFiles = pgTable(
  "board_files",
  {
    id: text("id").notNull(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    mimeType: text("mime_type").notNull(),
    dataUrl: text("data_url").notNull(),
    version: text("version"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.id] }),
    index("board_files_board_id_idx").on(table.boardId),
  ],
);

export type BoardRow = typeof boards.$inferSelect;
export type BoardFileRow = typeof boardFiles.$inferSelect;
