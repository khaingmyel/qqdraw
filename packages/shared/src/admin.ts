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

/** An inclusive UTC day range. `days` is derived and always at least 1. */
export type AdminAnalyticsWindow = {
  /** `YYYY-MM-DD`, inclusive. */
  from: string;
  /** `YYYY-MM-DD`, inclusive. */
  to: string;
  days: number;
};

/** One UTC day of activity. */
export type AdminDailyActivity = {
  /** `YYYY-MM-DD`, UTC. */
  date: string;
  accounts: number;
  boards: number;
  signIns: number;
};

/**
 * A figure for the selected window and the same figure for the window of equal
 * length immediately before it. The API returns both so the page can say "up 42%"
 * without a second request and without a timezone opinion of its own.
 */
export type AdminTrend = {
  current: number;
  previous: number;
};

export type AdminTopOwner = {
  id: string;
  name: string;
  email: string;
  boardCount: number;
};

export type AdminLargestBoard = {
  id: string;
  title: string;
  elementCount: number;
  updatedAt: string;
};

/**
 * The analytics section: activity over the selected window, a snapshot of
 * engagement that has no timestamp of its own, and the two leaderboards an
 * operator usually wants next. Every figure is derived from the rows the product
 * already writes — no separate analytics store, no client beacons.
 */
export type AdminAnalytics = {
  range: AdminAnalyticsWindow;
  /** One entry per day, oldest first, with no gaps. */
  series: AdminDailyActivity[];
  trends: {
    accountsCreated: AdminTrend;
    boardsCreated: AdminTrend;
    signIns: AdminTrend;
    uniqueSignIns: AdminTrend;
    membersAdded: AdminTrend;
    invitesSent: AdminTrend;
    filesUploaded: AdminTrend;
  };
  engagement: {
    /** Boards with at least one element. */
    populatedBoards: number;
    emptyBoards: number;
    averageElementsPerBoard: number;
    averageBoardsPerAccount: number;
    pendingInvites: number;
    liveSessions: number;
  };
  topOwners: AdminTopOwner[];
  largestBoards: AdminLargestBoard[];
  /** When the numbers were read, so "as of" is honest. */
  generatedAt: string;
};
