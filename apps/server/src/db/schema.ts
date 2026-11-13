import type { SceneElement } from "@qqdraw/shared";
import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Accounts.
 *
 * `google_sub` is the identity key, not `email`: Google's subject id is stable
 * for the life of the account, while an email can be renamed, reassigned when
 * someone leaves a Workspace, or shared by an alias. It is nullable because the
 * dev-only sign-in (Phase 0) creates accounts without a provider, and Postgres
 * allows many nulls under a unique constraint.
 */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  googleSub: text("google_sub").unique(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  avatarUrl: text("avatar_url"),
  /** The plan seam. Always "free" until Phase 3. */
  plan: text("plan").notNull().default("free"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
});

/**
 * Session cookies.
 *
 * `id` is the SHA-256 of the cookie's token, never the token itself: a database
 * leak must not be a set of working logins. Lookup is by hash, so this costs
 * nothing.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: text("user_agent"),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)],
);

export const boards = pgTable(
  "boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull().default("Untitled board"),
    /**
     * Who the board belongs to. Nullable only for boards created before
     * accounts existed: they are unreachable from every gallery and only
     * reachable by link, which is exactly what they were.
     */
    ownerId: uuid("owner_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    /**
     * `public` keeps the original rule — the link is the invitation, guests
     * included. `private` narrows that to the owner and invited members.
     */
    visibility: text("visibility", { enum: ["public", "private"] })
      .notNull()
      .default("public"),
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
  },
  (table) => [
    index("boards_owner_idx").on(table.ownerId),
    // The application validates this too; the database is the last word.
    check(
      "boards_visibility_check",
      sql`${table.visibility} in ('public', 'private')`,
    ),
  ],
);

/**
 * Invited members of a private board.
 *
 * An invitation is an account, not a link: a guest has no id to grant. The
 * invite *flow* (an emailed token that creates one of these rows) is still to
 * come; the table exists so the access rule has a single definition and the
 * flow is a route away rather than a migration away.
 */
export const boardMembers = pgTable(
  "board_members",
  {
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.userId] }),
    index("board_members_user_idx").on(table.userId),
  ],
);

/**
 * Pending invitations, by email.
 *
 * The row is the link: `token_hash` is a SHA-256 of a 256-bit token, so a
 * database leak is not a set of working invitations. One row per (board, email)
 * means re-inviting replaces the link instead of piling up live ones, and
 * accepting deletes the row so a link works once.
 */
export const boardInvites = pgTable(
  "board_invites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: uuid("invited_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("board_invites_board_email_idx").on(table.boardId, table.email),
    index("board_invites_board_idx").on(table.boardId),
  ],
);

/**
 * Accounts the owner has blocked from a board.
 *
 * A ban is keyed on the account, not the connection: a guest has no id to ban,
 * so guests can only be kicked. It survives the membership row, so banning and
 * re-inviting someone is two deliberate acts rather than one.
 */
export const boardBans = pgTable(
  "board_bans",
  {
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.userId] }),
    index("board_bans_user_idx").on(table.userId),
  ],
);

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

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type BoardRow = typeof boards.$inferSelect;
export type BoardFileRow = typeof boardFiles.$inferSelect;
export type BoardMemberRow = typeof boardMembers.$inferSelect;
export type BoardBanRow = typeof boardBans.$inferSelect;
export type BoardInviteRow = typeof boardInvites.$inferSelect;
