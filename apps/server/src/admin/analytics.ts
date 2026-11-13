import {
  type AdminAnalytics,
  type AdminAnalyticsWindow,
  type AdminDailyActivity,
  type AdminTrend,
} from "@qqdraw/shared";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../db/index.ts";
import { boards, users } from "../db/schema.ts";

/**
 * Platform analytics, derived from the rows the product already writes.
 *
 * There is no separate analytics store and no client beacon: accounts, boards,
 * sessions, memberships, invitations and files all carry a `created_at`, and
 * `last_seen_at` carries recency. That is enough to answer "is the platform
 * growing, and is the work on it alive?" without inventing a second source of
 * truth.
 *
 * The caller picks an inclusive `from`/`to` day range; days are UTC. A dashboard
 * that mixes the operator's timezone with stored timestamps produces off-by-one
 * charts across midnight, so the boundary is fixed here and stated on the page.
 */

const DAY_MS = 86_400_000;
const DEFAULT_DAYS = 30;
/** A year of daily buckets is already more chart than a page can read. */
const MAX_DAYS = 366;

export type AnalyticsWindow = AdminAnalyticsWindow & {
  /** Midnight UTC of the first day, inclusive. */
  start: Date;
  /** Midnight UTC of the day after the last day, exclusive. */
  endExclusive: Date;
  /** The same-length window immediately before `start`. */
  previousStart: Date;
};

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDay(value: string | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const date = new Date(`${value}T00:00:00Z`);
  // Re-serialising catches overflow like 2024-02-30, which Date would roll over.
  return Number.isNaN(date.getTime()) || isoDay(date) !== value ? null : value;
}

function addDays(day: string, amount: number): string {
  return isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + amount * DAY_MS));
}

function daysBetween(from: string, to: string): number {
  return (
    Math.round(
      (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
    ) + 1
  );
}

/**
 * Turns loose query values into a usable window: defaults to the last 30 days,
 * swaps a reversed range, never looks past today, and caps a runaway span at
 * `MAX_DAYS`. Unknown or malformed dates are ignored rather than rejected — a
 * dashboard URL with a typo should still render something honest.
 */
export function resolveAnalyticsWindow(
  fromValue?: string,
  toValue?: string,
): AnalyticsWindow {
  const today = isoDay(new Date());

  let to = parseDay(toValue) ?? today;
  if (to > today) to = today;

  let from = parseDay(fromValue) ?? addDays(to, -(DEFAULT_DAYS - 1));
  if (from > to) {
    const earlier = to;
    to = from > today ? today : from;
    from = earlier;
  }
  if (from > to) from = to;

  if (daysBetween(from, to) > MAX_DAYS) {
    from = addDays(to, -(MAX_DAYS - 1));
  }

  const days = daysBetween(from, to);

  return {
    from,
    to,
    days,
    start: new Date(`${from}T00:00:00Z`),
    endExclusive: new Date(`${addDays(to, 1)}T00:00:00Z`),
    previousStart: new Date(`${addDays(from, -days)}T00:00:00Z`),
  };
}

type TrendRow = {
  accounts_current: number;
  accounts_previous: number;
  boards_current: number;
  boards_previous: number;
  sign_ins_current: number;
  sign_ins_previous: number;
  unique_sign_ins_current: number;
  unique_sign_ins_previous: number;
  members_current: number;
  members_previous: number;
  invites_current: number;
  invites_previous: number;
  files_current: number;
  files_previous: number;
};

type SeriesRow = {
  date: string;
  accounts: number;
  boards: number;
  sign_ins: number;
};

type EngagementRow = {
  populated: number;
  empty: number;
  average_elements: number;
  average_boards: number;
  pending_invites: number;
  live_sessions: number;
};

function trend(current: number | null, previous: number | null): AdminTrend {
  return { current: Number(current ?? 0), previous: Number(previous ?? 0) };
}

export async function adminAnalytics(
  fromValue?: string,
  toValue?: string,
): Promise<AdminAnalytics> {
  const window = resolveAnalyticsWindow(fromValue, toValue);

  const start = window.start.toISOString();
  const end = window.endExclusive.toISOString();
  const previousStart = window.previousStart.toISOString();

  const [trendRows, seriesRows, engagementRows, topOwners, largestBoards] =
    await Promise.all([
      db.execute(sql`
        select
          (select count(*) from users
            where created_at >= ${start}::timestamptz
              and created_at < ${end}::timestamptz)::int as accounts_current,
          (select count(*) from users
            where created_at >= ${previousStart}::timestamptz
              and created_at < ${start}::timestamptz)::int as accounts_previous,
          (select count(*) from boards
            where created_at >= ${start}::timestamptz
              and created_at < ${end}::timestamptz)::int as boards_current,
          (select count(*) from boards
            where created_at >= ${previousStart}::timestamptz
              and created_at < ${start}::timestamptz)::int as boards_previous,
          (select count(*) from sessions
            where created_at >= ${start}::timestamptz
              and created_at < ${end}::timestamptz)::int as sign_ins_current,
          (select count(*) from sessions
            where created_at >= ${previousStart}::timestamptz
              and created_at < ${start}::timestamptz)::int as sign_ins_previous,
          (select count(distinct user_id) from sessions
            where created_at >= ${start}::timestamptz
              and created_at < ${end}::timestamptz)::int as unique_sign_ins_current,
          (select count(distinct user_id) from sessions
            where created_at >= ${previousStart}::timestamptz
              and created_at < ${start}::timestamptz)::int as unique_sign_ins_previous,
          (select count(*) from board_members
            where created_at >= ${start}::timestamptz
              and created_at < ${end}::timestamptz)::int as members_current,
          (select count(*) from board_members
            where created_at >= ${previousStart}::timestamptz
              and created_at < ${start}::timestamptz)::int as members_previous,
          (select count(*) from board_invites
            where created_at >= ${start}::timestamptz
              and created_at < ${end}::timestamptz)::int as invites_current,
          (select count(*) from board_invites
            where created_at >= ${previousStart}::timestamptz
              and created_at < ${start}::timestamptz)::int as invites_previous,
          (select count(*) from board_files
            where created_at >= ${start}::timestamptz
              and created_at < ${end}::timestamptz)::int as files_current,
          (select count(*) from board_files
            where created_at >= ${previousStart}::timestamptz
              and created_at < ${start}::timestamptz)::int as files_previous
      `) as unknown as TrendRow[],
      db.execute(sql`
        with days as (
          select generate_series(
            ${start}::timestamptz,
            ${end}::timestamptz - interval '1 day',
            interval '1 day'
          ) as day
        )
        select
          to_char(day at time zone 'utc', 'YYYY-MM-DD') as date,
          (select count(*) from users u
            where u.created_at >= day and u.created_at < day + interval '1 day')::int
            as accounts,
          (select count(*) from boards b
            where b.created_at >= day and b.created_at < day + interval '1 day')::int
            as boards,
          (select count(*) from sessions s
            where s.created_at >= day and s.created_at < day + interval '1 day')::int
            as sign_ins
        from days
        order by day
      `) as unknown as SeriesRow[],
      db.execute(sql`
        select
          (select count(*) from boards
            where jsonb_array_length(elements) > 0)::int as populated,
          (select count(*) from boards
            where jsonb_array_length(elements) = 0)::int as empty,
          (select coalesce(avg(jsonb_array_length(elements)), 0)::float8
            from boards) as average_elements,
          (select coalesce(avg(board_count), 0)::float8 from (
            select count(b.id) as board_count
            from users u left join boards b on b.owner_id = u.id
            group by u.id
          ) owned) as average_boards,
          (select count(*) from board_invites
            where expires_at > now())::int as pending_invites,
          (select count(*) from sessions
            where expires_at > now())::int as live_sessions
      `) as unknown as EngagementRow[],
      db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          boardCount: sql<number>`count(${boards.id})::int`,
        })
        .from(users)
        .innerJoin(boards, eq(boards.ownerId, users.id))
        .groupBy(users.id)
        .orderBy(desc(sql`count(${boards.id})`), asc(users.createdAt))
        .limit(5),
      db
        .select({
          id: boards.id,
          title: boards.title,
          elementCount: sql<number>`jsonb_array_length(${boards.elements})::int`,
          updatedAt: boards.updatedAt,
        })
        .from(boards)
        .orderBy(
          desc(sql`jsonb_array_length(${boards.elements})`),
          desc(boards.updatedAt),
        )
        .limit(5),
    ]);

  const row = trendRows[0];
  const engagement = engagementRows[0];

  const series: AdminDailyActivity[] = seriesRows.map((entry) => ({
    date: entry.date,
    accounts: Number(entry.accounts),
    boards: Number(entry.boards),
    signIns: Number(entry.sign_ins),
  }));

  return {
    range: { from: window.from, to: window.to, days: window.days },
    series,
    trends: {
      accountsCreated: trend(row?.accounts_current, row?.accounts_previous),
      boardsCreated: trend(row?.boards_current, row?.boards_previous),
      signIns: trend(row?.sign_ins_current, row?.sign_ins_previous),
      uniqueSignIns: trend(
        row?.unique_sign_ins_current,
        row?.unique_sign_ins_previous,
      ),
      membersAdded: trend(row?.members_current, row?.members_previous),
      invitesSent: trend(row?.invites_current, row?.invites_previous),
      filesUploaded: trend(row?.files_current, row?.files_previous),
    },
    engagement: {
      populatedBoards: Number(engagement?.populated ?? 0),
      emptyBoards: Number(engagement?.empty ?? 0),
      averageElementsPerBoard: Number(engagement?.average_elements ?? 0),
      averageBoardsPerAccount: Number(engagement?.average_boards ?? 0),
      pendingInvites: Number(engagement?.pending_invites ?? 0),
      liveSessions: Number(engagement?.live_sessions ?? 0),
    },
    topOwners: topOwners.map((owner) => ({
      id: owner.id,
      name: owner.name,
      email: owner.email,
      boardCount: Number(owner.boardCount),
    })),
    largestBoards: largestBoards.map((board) => ({
      id: board.id,
      title: board.title,
      elementCount: Number(board.elementCount),
      updatedAt: board.updatedAt.toISOString(),
    })),
    generatedAt: new Date().toISOString(),
  };
}
