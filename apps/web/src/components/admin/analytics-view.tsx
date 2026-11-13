import {
  type AdminAnalytics,
  type AdminDailyActivity,
  type AdminLargestBoard,
  type AdminTopOwner,
  type AdminTrend,
} from "@qqdraw/shared";
import Link from "next/link";
import { formatDay, formatRelativeTime } from "@/lib/format";

/**
 * The analytics section.
 *
 * Three reading heights, in the order an operator asks the questions: how much
 * happened in the window (trend figures, with the previous window beside them),
 * when it happened (the daily chart), and what the work looks like now
 * (engagement, busiest owners, largest boards).
 *
 * The chart is CSS bars rather than an SVG or a chart dependency: the data is a
 * handful of small integers per day, and bars are selectable, printable and
 * theme correctly with the surface ramp. A visually hidden table carries the same
 * numbers for screen readers.
 */

function RangeForm({ from, to }: { from: string; to: string }) {
  return (
    <form
      method="get"
      action="/admin/analytics"
      className="flex flex-wrap items-end gap-2"
    >
      <label className="flex flex-col gap-1">
        <span className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          From
        </span>
        <input
          type="date"
          name="from"
          defaultValue={from}
          required
          className="h-8 rounded-control border border-line bg-surface-subtle px-2 font-mono text-[11px] text-ink outline-none focus-visible:bg-surface"
        />
      </label>

      <label className="flex flex-col gap-1">
        <span className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          To
        </span>
        <input
          type="date"
          name="to"
          defaultValue={to}
          required
          className="h-8 rounded-control border border-line bg-surface-subtle px-2 font-mono text-[11px] text-ink outline-none focus-visible:bg-surface"
        />
      </label>

      <button
        type="submit"
        className="h-8 rounded-control bg-ink px-3 text-[11px] font-medium text-surface transition-opacity hover:opacity-90"
      >
        Apply
      </button>

      <Link
        href="/admin/analytics"
        className="flex h-8 items-center text-[11px] text-muted transition-colors hover:text-ink"
      >
        Last 30 days
      </Link>
    </form>
  );
}

/** "Up 42% vs the previous window", or an honest answer when there is no base. */
function describeTrend(value: AdminTrend, days: number): string {
  if (value.previous === 0) {
    return value.current === 0
      ? "No activity in either window"
      : "New this window";
  }

  const change = Math.round(
    ((value.current - value.previous) / value.previous) * 100,
  );
  const unit = days === 1 ? "day" : "days";

  if (change === 0) return `Level with the previous ${days} ${unit}`;

  const sign = change > 0 ? "+" : "";
  return `${sign}${change}% vs the previous ${days} ${unit}`;
}

function TrendFigure({
  label,
  value,
  days,
  compact = false,
}: {
  label: string;
  value: AdminTrend;
  days: number;
  compact?: boolean;
}) {
  return (
    <div className="bg-surface p-3 sm:p-4">
      <dt className="text-[10px] tracking-[0.08em] text-muted uppercase">
        {label}
      </dt>
      <dd
        className={`mt-1 font-mono tabular-nums ${
          compact ? "text-lg sm:text-xl" : "text-xl sm:text-2xl"
        }`}
      >
        {value.current.toLocaleString("en-US")}
      </dd>
      <dd className="mt-1 text-[11px] leading-relaxed text-secondary">
        {describeTrend(value, days)}
      </dd>
    </div>
  );
}

function ActivityChart({ series }: { series: AdminDailyActivity[] }) {
  const peak = Math.max(
    1,
    ...series.map((day) => Math.max(day.accounts, day.boards)),
  );

  const first = series[0]?.date;
  const middle = series[Math.floor(series.length / 2)]?.date;
  const last = series[series.length - 1]?.date;

  return (
    <figure className="mt-10">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Daily activity
        </h2>

        <span className="flex items-center gap-3 font-mono text-[10px] tracking-[0.04em] text-muted uppercase">
          <span className="flex items-center gap-1.5">
            <span className="size-2 bg-ink" />
            Accounts
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 bg-line-strong" />
            Boards
          </span>
        </span>
      </figcaption>

      <div
        role="img"
        aria-label={`New accounts and boards per day, ${first ? formatDay(first) : "the first day"} to ${last ? formatDay(last) : "today"}. The table below carries the numbers.`}
        className="mt-4 flex h-40 items-end gap-[3px] border-b border-line"
      >
        {series.map((day) => (
          <div
            key={day.date}
            className="flex h-full flex-1 items-end gap-px"
            title={`${formatDay(day.date)} — ${day.accounts} accounts, ${day.boards} boards, ${day.signIns} sign-ins`}
          >
            <span
              className="w-1/2 bg-ink"
              style={{ height: `${(day.accounts / peak) * 100}%` }}
            />
            <span
              className="w-1/2 bg-line-strong"
              style={{ height: `${(day.boards / peak) * 100}%` }}
            />
          </div>
        ))}
      </div>

      <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-muted">
        <span>{first ? formatDay(first) : ""}</span>
        <span>{middle ? formatDay(middle) : ""}</span>
        <span>{last ? formatDay(last) : ""}</span>
      </div>

      <table className="sr-only">
        <caption>Daily new accounts, boards and sign-ins</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Accounts</th>
            <th scope="col">Boards</th>
            <th scope="col">Sign-ins</th>
          </tr>
        </thead>
        <tbody>
          {series.map((day) => (
            <tr key={day.date}>
              <th scope="row">{day.date}</th>
              <td>{day.accounts}</td>
              <td>{day.boards}</td>
              <td>{day.signIns}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

function Engagement({
  engagement,
}: {
  engagement: AdminAnalytics["engagement"];
}) {
  const figures = [
    { label: "Boards with content", value: engagement.populatedBoards },
    { label: "Empty boards", value: engagement.emptyBoards },
    {
      label: "Avg. items per board",
      value: engagement.averageElementsPerBoard.toFixed(1),
    },
    {
      label: "Avg. boards per account",
      value: engagement.averageBoardsPerAccount.toFixed(1),
    },
    { label: "Pending invitations", value: engagement.pendingInvites },
    { label: "Live sessions", value: engagement.liveSessions },
  ];

  return (
    <section className="mt-10">
      <div className="border-b border-line pb-2">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Engagement now
        </h2>
        <p className="mt-1 text-[11px] leading-relaxed text-muted">
          A snapshot, not a window: the shape of the work on the platform at this
          moment.
        </p>
      </div>

      <dl className="mt-3 grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-3">
        {figures.map((figure) => (
          <div key={figure.label} className="bg-surface p-3 sm:p-4">
            <dt className="text-[10px] tracking-[0.08em] text-muted uppercase">
              {figure.label}
            </dt>
            <dd className="mt-1 font-mono text-lg tabular-nums sm:text-xl">
              {typeof figure.value === "number"
                ? figure.value.toLocaleString("en-US")
                : figure.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function TopOwners({ owners }: { owners: AdminTopOwner[] }) {
  return (
    <section>
      <div className="mb-2 border-b border-line pb-2">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Busiest owners
        </h2>
      </div>

      {owners.length === 0 ? (
        <p className="py-4 text-xs text-muted">No board has an owner yet.</p>
      ) : (
        <ul>
          {owners.map((owner) => (
            <li
              key={owner.id}
              className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
            >
              <span className="min-w-0">
                <span className="block truncate text-[13px] text-ink">
                  {owner.name}
                </span>
                <span className="block truncate font-mono text-[11px] text-muted">
                  {owner.email}
                </span>
              </span>

              <Link
                href={`/admin/accounts?q=${encodeURIComponent(owner.email)}`}
                className="shrink-0 font-mono text-[11px] tabular-nums text-secondary transition-colors hover:text-ink"
              >
                {owner.boardCount.toLocaleString("en-US")}{" "}
                {owner.boardCount === 1 ? "board" : "boards"}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function LargestBoards({ boards }: { boards: AdminLargestBoard[] }) {
  return (
    <section>
      <div className="mb-2 border-b border-line pb-2">
        <h2 className="text-[11px] font-medium tracking-[0.08em] text-secondary uppercase">
          Largest boards
        </h2>
      </div>

      {boards.length === 0 ? (
        <p className="py-4 text-xs text-muted">No board exists yet.</p>
      ) : (
        <ul>
          {boards.map((board) => (
            <li
              key={board.id}
              className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
            >
              <Link
                href={`/admin/boards?q=${encodeURIComponent(board.title)}`}
                className="min-w-0 text-[13px] text-ink transition-colors hover:text-secondary"
              >
                <span className="block truncate">{board.title}</span>
              </Link>

              <span className="flex shrink-0 items-baseline gap-3 font-mono text-[11px] tabular-nums text-muted">
                <span>
                  {board.elementCount.toLocaleString("en-US")}{" "}
                  {board.elementCount === 1 ? "item" : "items"}
                </span>
                <span>{formatRelativeTime(board.updatedAt)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function AnalyticsView({ analytics }: { analytics: AdminAnalytics }) {
  const { range, trends } = analytics;
  const clock = new Date(analytics.generatedAt).toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  });

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <p className="font-mono text-[11px] text-muted">
          {formatDay(range.from)} – {formatDay(range.to)} · UTC days · as of{" "}
          {clock} UTC
        </p>
        <RangeForm from={range.from} to={range.to} />
      </div>

      <dl className="mt-6 grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        <TrendFigure
          label="New accounts"
          value={trends.accountsCreated}
          days={range.days}
        />
        <TrendFigure
          label="New boards"
          value={trends.boardsCreated}
          days={range.days}
        />
        <TrendFigure
          label="Sign-ins"
          value={trends.signIns}
          days={range.days}
        />
        <TrendFigure
          label="Unique sign-ins"
          value={trends.uniqueSignIns}
          days={range.days}
        />
      </dl>

      <dl className="mt-3 grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-3">
        <TrendFigure
          label="Members added"
          value={trends.membersAdded}
          days={range.days}
          compact
        />
        <TrendFigure
          label="Invitations sent"
          value={trends.invitesSent}
          days={range.days}
          compact
        />
        <TrendFigure
          label="Files uploaded"
          value={trends.filesUploaded}
          days={range.days}
          compact
        />
      </dl>

      <ActivityChart series={analytics.series} />
      <Engagement engagement={analytics.engagement} />

      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        <TopOwners owners={analytics.topOwners} />
        <LargestBoards boards={analytics.largestBoards} />
      </div>
    </div>
  );
}
