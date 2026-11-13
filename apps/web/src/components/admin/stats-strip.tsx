import type { AdminStats } from "@qqdraw/shared";

/**
 * The overview strip.
 *
 * A 3×3 grid of measurements with hairline separators drawn by a one-pixel grid
 * gap over a `line` background — no nested cards, which is the design system's
 * rule for static structure. Numbers are mono and tabular so a column reads as a
 * column.
 */
const ITEMS: { key: keyof AdminStats; label: string }[] = [
  { key: "users", label: "Accounts" },
  { key: "boards", label: "Boards" },
  { key: "admins", label: "Admins" },
  { key: "publicBoards", label: "Public" },
  { key: "privateBoards", label: "Private" },
  { key: "sessions", label: "Sessions" },
  { key: "boardMembers", label: "Members" },
  { key: "boardInvites", label: "Invites" },
  { key: "boardFiles", label: "Files" },
];

export function StatsStrip({ stats }: { stats: AdminStats }) {
  return (
    <dl className="mt-8 grid grid-cols-3 gap-px overflow-hidden rounded-card border border-line bg-line">
      {ITEMS.map((item) => (
        <div key={item.key} className="bg-surface p-3 sm:p-4">
          <dt className="text-[10px] tracking-[0.08em] text-muted uppercase">
            {item.label}
          </dt>
          <dd className="mt-1 font-mono text-xl tabular-nums sm:text-2xl">
            {stats[item.key].toLocaleString("en-US")}
          </dd>
        </div>
      ))}
    </dl>
  );
}
