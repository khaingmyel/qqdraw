const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function formatRelativeTime(iso: string, now = Date.now()): string {
  const timestamp = new Date(iso).getTime();
  if (Number.isNaN(timestamp)) return "";

  const diff = timestamp - now;
  const magnitude = Math.abs(diff);

  if (magnitude < MINUTE) return "just now";
  if (magnitude < HOUR) return RELATIVE.format(Math.round(diff / MINUTE), "minute");
  if (magnitude < DAY) return RELATIVE.format(Math.round(diff / HOUR), "hour");
  if (magnitude < 30 * DAY) return RELATIVE.format(Math.round(diff / DAY), "day");

  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
