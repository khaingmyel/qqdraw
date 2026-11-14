import type { SceneElement } from "@qqdraw/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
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
     * `private` is the default: a board starts with only its owner able to open
     * it, so sharing is always a decision rather than an accident. `public`
     * keeps the original rule — the link is the invitation, guests included.
     */
    visibility: text("visibility", { enum: ["public", "private"] })
      .notNull()
      .default("private"),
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

/**
 * Uploaded images and other binary files, by the Excalidraw file id.
 *
 * The bytes are not here. They live in the deployment's content-addressed blob
 * store (`FILES_DIR`), and this row is the metadata that names them: `sha256`
 * picks the blob, `mime_type` rebuilds the data URL, and `size_bytes` makes
 * storage reportable without touching the disk. Equal images share one blob,
 * which is also what lets a reaper collect a blob once no row names it.
 */
export const boardFiles = pgTable(
  "board_files",
  {
    id: text("id").notNull(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    mimeType: text("mime_type").notNull(),
    sha256: text("sha256"),
    sizeBytes: integer("size_bytes"),
    /**
     * Where the bytes were kept before the blob store existed. Rows created
     * since leave it null; a row that still carries it is adopted on first read
     * (see `loadScene`), so an upgraded database heals as boards are opened.
     */
    dataUrl: text("data_url"),
    version: text("version"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.id] }),
    index("board_files_board_id_idx").on(table.boardId),
    // The reaper asks "does anything still name this blob?"; so does dedupe.
    index("board_files_sha256_idx").on(table.sha256),
  ],
);

/**
 * Comments pinned to the canvas, and their replies.
 *
 * One table for both: a reply is a row with a `parent_id`, so loading a board is
 * one ordered read and a thread needs no second query. Positions are scene
 * coordinates (double precision, because a zoomed-in pin can land on a
 * fractional unit), and `resolved` is only meaningful on a root — resolving is a
 * property of the thread, and a reply is resolved with the thread it belongs to.
 *
 * The author is denormalised into three columns rather than joined from
 * `users`: a comment outlives the session that wrote it, and a guest has no row
 * to join. `id` is the client's, which makes a retried create idempotent.
 */
export const boardComments = pgTable(
  "board_comments",
  {
    id: text("id").notNull(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    parentId: text("parent_id"),
    x: doublePrecision("x").notNull(),
    y: doublePrecision("y").notNull(),
    body: text("body").notNull(),
    authorId: text("author_id").notNull(),
    authorName: text("author_name").notNull(),
    authorKind: text("author_kind", { enum: ["human", "agent"] })
      .notNull()
      .default("human"),
    resolved: boolean("resolved").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.id] }),
    index("board_comments_board_created_idx").on(table.boardId, table.createdAt),
  ],
);

/**
 * The board's chat log.
 *
 * Durable, so a late join can read what was said before they arrived; bounded by
 * the room (and by the load query) so a long-lived board cannot grow it forever.
 * Same denormalised author as comments, for the same reason.
 */
export const boardChatMessages = pgTable(
  "board_chat_messages",
  {
    id: text("id").notNull(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => boards.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: text("author_id").notNull(),
    authorName: text("author_name").notNull(),
    authorKind: text("author_kind", { enum: ["human", "agent"] })
      .notNull()
      .default("human"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.boardId, table.id] }),
    index("board_chat_board_created_idx").on(table.boardId, table.createdAt),
  ],
);

/**
 * Platform administrators.
 *
 * Deliberately a separate identity from `users`: an administrator signs in with
 * a username and password at `/admin`, not with Google or a board account, and
 * must not inherit a board owner's gallery or ownership. The default account is
 * seeded from the environment (`PLATFORM_ADMIN_USERNAME`/`..._PASSWORD`); every
 * other admin is created from the dashboard.
 *
 * `password_hash` is a Bun.password (argon2id) hash. `username` is stored
 * lower case so sign-in is case-insensitive and the unique index is meaningful.
 */
export const platformAdmins = pgTable("platform_admins", {
  id: uuid("id").primaryKey().defaultRandom(),
  username: text("username").notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

/**
 * Administrator session cookies.
 *
 * The same shape and reasoning as `sessions`: `id` is the SHA-256 of the opaque
 * cookie token, so a database leak is not a set of working admin logins. It is a
 * separate table from `sessions` because an admin is not a `users` row — mixing
 * them would make a user id a candidate admin credential.
 */
export const platformAdminSessions = pgTable(
  "platform_admin_sessions",
  {
    id: text("id").primaryKey(),
    adminId: uuid("admin_id")
      .notNull()
      .references(() => platformAdmins.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    userAgent: text("user_agent"),
  },
  (table) => [index("platform_admin_sessions_admin_idx").on(table.adminId)],
);

/**
 * Platform-wide settings.
 *
 * One row, `id = 'global'`. A single row rather than a key/value table because
 * every field here is typed and wired to behaviour: a new setting is a column
 * and a migration, which is the point at which it should be reviewed.
 *
 * `max_boards_per_account = 0` means unlimited. `updated_at` is informational.
 */
export const platformSettings = pgTable(
  "platform_settings",
  {
    id: text("id").primaryKey().default("global"),
    aiEnabled: boolean("ai_enabled").notNull().default(true),
    aiAccess: text("ai_access", { enum: ["everyone", "whitelist"] })
      .notNull()
      .default("everyone"),
    defaultBoardVisibility: text("default_board_visibility", {
      enum: ["public", "private"],
    })
      .notNull()
      .default("private"),
    maxBoardsPerAccount: integer("max_boards_per_account")
      .notNull()
      .default(0),
    /**
     * Turns one account may start per hour. Nullable on purpose: null means
     * "this deployment's AGENT_ASKS_PER_HOUR", so an administrator can tune the
     * budget without a redeploy while an untouched deployment still follows its
     * environment file.
     */
    agentAsksPerHour: integer("agent_asks_per_hour"),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    check(
      "platform_settings_ai_access_check",
      sql`${table.aiAccess} in ('everyone', 'whitelist')`,
    ),
    check(
      "platform_settings_visibility_check",
      sql`${table.defaultBoardVisibility} in ('public', 'private')`,
    ),
    check(
      "platform_settings_max_boards_check",
      sql`${table.maxBoardsPerAccount} >= 0`,
    ),
    check(
      "platform_settings_agent_asks_check",
      sql`${table.agentAsksPerHour} is null or ${table.agentAsksPerHour} > 0`,
    ),
  ],
);

/**
 * Accounts allowed to use the agent when `platform_settings.ai_access` is
 * `'whitelist'`.
 *
 * Keyed on the account with a cascade delete: removing an account must not leave
 * an allow-list row that could be re-attached to a later identity. `added_by` is
 * the administrator who added it, and goes null if that administrator is
 * removed — the row is about the user, not about who added it.
 */
export const platformAiWhitelist = pgTable("platform_ai_whitelist", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  addedBy: uuid("added_by").references(() => platformAdmins.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type UserRow = typeof users.$inferSelect;
export type SessionRow = typeof sessions.$inferSelect;
export type BoardRow = typeof boards.$inferSelect;
export type BoardFileRow = typeof boardFiles.$inferSelect;
export type BoardMemberRow = typeof boardMembers.$inferSelect;
export type BoardBanRow = typeof boardBans.$inferSelect;
export type BoardInviteRow = typeof boardInvites.$inferSelect;
export type BoardCommentRow = typeof boardComments.$inferSelect;
export type BoardChatMessageRow = typeof boardChatMessages.$inferSelect;
export type PlatformAdminRow = typeof platformAdmins.$inferSelect;
export type PlatformAdminSessionRow =
  typeof platformAdminSessions.$inferSelect;
export type PlatformSettingsRow = typeof platformSettings.$inferSelect;
export type PlatformAiWhitelistRow =
  typeof platformAiWhitelist.$inferSelect;
