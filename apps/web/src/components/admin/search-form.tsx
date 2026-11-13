import Link from "next/link";

/**
 * A GET search box for one dashboard section.
 *
 * Plain GET, so it works before hydration, the result is a shareable URL, and
 * submitting always resets `page` — a new filter should start at the first page,
 * not the fourth page of the previous one.
 */
export function SearchForm({
  action,
  defaultValue,
  placeholder,
  hidden,
}: {
  action: string;
  defaultValue: string;
  placeholder: string;
  /** Other filters that should survive a search (e.g. board visibility). */
  hidden?: Record<string, string | undefined>;
}) {
  return (
    <form method="get" action={action} className="flex items-center gap-1.5">
      {Object.entries(hidden ?? {}).map(([name, value]) =>
        value ? (
          <input key={name} type="hidden" name={name} value={value} />
        ) : null,
      )}
      <input
        name="q"
        type="search"
        defaultValue={defaultValue}
        placeholder={placeholder}
        aria-label={placeholder}
        maxLength={100}
        className="h-7 w-48 rounded-control border border-line bg-surface-subtle px-2 text-xs outline-none placeholder:text-muted focus-visible:bg-surface"
      />
      <button
        type="submit"
        className="h-7 rounded-control border border-line px-2 text-[11px] text-secondary transition-colors hover:border-line-strong hover:text-ink"
      >
        Search
      </button>
      {defaultValue ? (
        <Link
          href={action}
          className="px-1 text-[11px] text-muted underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink"
        >
          Clear
        </Link>
      ) : null}
    </form>
  );
}
