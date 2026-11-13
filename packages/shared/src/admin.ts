import type { BoardVisibility } from "./protocol";

/**
 * The platform-administration contract between the API and the web app.
 *
 * An administrator is a separate identity from `AccountUser` (see
 * `schema.ts`): a username and a password, not an email and a provider. The
 * dashboard therefore has its own `/api/admin` surface and its own cookie, and
 * nothing here is ever shown on a board.
 */

export type PlatformAdmin = {
  id: string;
  username: string;
  createdAt: string;
  lastLoginAt: string | null;
};

/**
 * `null` means "not signed in as an administrator", not an error: the page
 * branches on it to render the sign-in form instead of a 401.
 *
 * `available` is false only when the server has no seeded administrator and no
 * environment credentials — the sign-in form then says so instead of rejecting
 * every attempt with a generic "invalid credentials".
 */
export type AdminMeResponse = {
  admin: PlatformAdmin | null;
  available: boolean;
};

/**
 * A page of dashboard rows. The caller asks for a page number and a size, which
 * is what the UI has; the service turns that into SQL. `total` is the count under
 * the same filter, so the footer can say "41–60 of 1,284" honestly without a
 * second request.
 */
export type AdminPage<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};

/** One row per figure in the overview strip. */
export type AdminStats = {
  users: number;
  boards: number;
  publicBoards: number;
  privateBoards: number;
  boardMembers: number;
  boardInvites: number;
  boardFiles: number;
  /** Live user sessions, i.e. what "signed in right now-ish" roughly means. */
  sessions: number;
  admins: number;
};

/** An account as the dashboard lists it, with the figures moderation needs. */
export type AdminUserListItem = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  plan: string;
  createdAt: string;
  lastSeenAt: string | null;
  /** True when the account has a Google identity attached. */
  googleLinked: boolean;
  /** Boards this account owns. Deleting the account deletes them. */
  boardCount: number;
};

/** A board as the dashboard lists it, with its owner resolved. */
export type AdminBoardListItem = {
  id: string;
  title: string;
  visibility: BoardVisibility;
  ownerId: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
  elementCount: number;
  createdAt: string;
  updatedAt: string;
};

/** What the "add administrator" form posts. */
export type CreateAdminInput = {
  username: string;
  password: string;
};
