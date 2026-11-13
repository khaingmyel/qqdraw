import { Skeleton } from "@/components/skeleton";

/**
 * Skeletons for the administration panel.
 *
 * Each one mirrors the surface it stands in for rather than standing in for "a
 * page": the rail keeps its five sections and their counts, a table keeps its
 * columns, filter bar and paging footer, and settings keeps the row rhythm of
 * the form. That is what makes the swap feel like the same page finishing rather
 * than a different page arriving. Every root is `aria-hidden`: a placeholder is
 * not content a screen reader should announce.
 */

/** The heading bones shared by the panel shell and each section's `loading.tsx`. */
export function PageHeadingSkeleton() {
  return (
    <section className="max-w-2xl" aria-hidden="true">
      <Skeleton className="h-2.5 w-28 rounded-card" />
      <Skeleton className="mt-3 h-7 w-52 rounded-card" />
      <div className="mt-3 space-y-1.5">
        <Skeleton className="h-3.5 w-full rounded-card" />
        <Skeleton className="h-3.5 w-2/3 rounded-card" />
      </div>
    </section>
  );
}

/** The section rail: a label and five links, each with a right-aligned count. */
export function AdminSidebarSkeleton() {
  return (
    <aside
      aria-hidden="true"
      className="border-b border-line pb-3 lg:border-r lg:border-b-0 lg:pr-5 lg:pb-0"
    >
      <Skeleton className="mb-2 hidden h-2.5 w-12 rounded-card lg:block" />

      <div className="flex gap-1 overflow-hidden lg:flex-col">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div
            key={index}
            className="flex h-8 shrink-0 items-center justify-between gap-3 rounded-control px-2.5 lg:w-full"
          >
            <Skeleton className="h-2.5 w-16 rounded-card" />
            {index >= 2 && index <= 4 ? (
              <Skeleton className="h-2 w-5 rounded-card" />
            ) : null}
          </div>
        ))}
      </div>
    </aside>
  );
}

/** The signed-in shell while the rail's totals load. */
export function AdminPanelSkeleton() {
  return (
    <div className="flex flex-1 flex-col gap-6 py-6 lg:grid lg:grid-cols-[196px_minmax(0,1fr)] lg:items-start lg:gap-10 lg:py-8">
      <AdminSidebarSkeleton />
      <div className="min-w-0 flex-1">
        <PageHeadingSkeleton />
      </div>
    </div>
  );
}

/** The 3×3 measurement grid on the overview. */
export function AdminStatsSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="mt-8 grid grid-cols-3 gap-px overflow-hidden rounded-card border border-line bg-line"
    >
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((index) => (
        <div key={index} className="bg-surface p-3 sm:p-4">
          <Skeleton className="h-2.5 w-12 rounded-card" />
          <Skeleton className="mt-1.5 h-6 w-10 rounded-card sm:h-7" />
        </div>
      ))}
    </div>
  );
}

/** The overview: the measurement grid above the two "newest" lists. */
export function OverviewSkeleton() {
  return (
    <div aria-hidden="true">
      <AdminStatsSkeleton />

      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        {[0, 1].map((section) => (
          <section key={section}>
            <div className="mb-2 flex items-baseline justify-between gap-3 border-b border-line pb-2">
              <Skeleton className="h-2.5 w-28 rounded-card" />
              <Skeleton className="h-2 w-10 rounded-card" />
            </div>

            <div>
              {[0, 1, 2, 3, 4].map((row) => (
                <div
                  key={row}
                  className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className="h-3 w-32 rounded-card" />
                    <Skeleton className="h-2.5 w-48 rounded-card" />
                  </div>
                  <Skeleton className="h-2.5 w-10 rounded-card" />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Shared table bones: count row, column heads, rows and the paging footer. */
function TableBones({
  columns,
  rows,
  minWidth,
}: {
  columns: number;
  rows: number;
  minWidth: string;
}) {
  return (
    <div className="overflow-x-auto">
      <table
        className="w-full border-collapse text-left text-sm"
        style={{ minWidth }}
      >
        <thead>
          <tr>
            {Array.from({ length: columns }, (_, column) => (
              <th key={column} className="py-2 pr-4">
                <Skeleton
                  className={`h-2 rounded-card ${
                    column === 0 ? "w-14" : "w-10"
                  }`}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, row) => (
            <tr key={row} className="border-t border-line align-middle">
              {Array.from({ length: columns }, (_, column) => (
                <td key={column} className="py-2.5 pr-4">
                  {column === 0 ? (
                    <div className="space-y-1.5">
                      <Skeleton className="h-3 w-32 rounded-card" />
                      <Skeleton className="h-2.5 w-44 rounded-card" />
                    </div>
                  ) : (
                    <Skeleton className="h-2.5 w-14 rounded-card" />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PaginationBones() {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
      <Skeleton className="h-2.5 w-20 rounded-card" />
      <div className="flex items-center gap-2">
        <Skeleton className="h-7 w-16 rounded-control" />
        <Skeleton className="h-2.5 w-16 rounded-card" />
        <Skeleton className="h-7 w-12 rounded-control" />
      </div>
    </div>
  );
}

/** Accounts: count, search, six columns and paging. */
export function AccountsSkeleton() {
  return (
    <section className="mt-8" aria-hidden="true">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <Skeleton className="h-3 w-28 rounded-card" />
        <Skeleton className="h-8 w-56 rounded-control" />
      </div>

      <TableBones columns={6} rows={8} minWidth="760px" />
      <PaginationBones />
    </section>
  );
}

/** Boards: count, the visibility switch, search, six columns and paging. */
export function BoardsSkeleton() {
  return (
    <section className="mt-8" aria-hidden="true">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <Skeleton className="h-3 w-28 rounded-card" />
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-7 w-32 rounded-[5px]" />
          <Skeleton className="h-8 w-56 rounded-control" />
        </div>
      </div>

      <TableBones columns={6} rows={8} minWidth="820px" />
      <PaginationBones />
    </section>
  );
}

/** Administrators: the list plus the add form underneath it. */
export function AdminsSkeleton() {
  return (
    <section className="mt-10" aria-hidden="true">
      <div className="mb-3 border-b border-line pb-2">
        <Skeleton className="h-3 w-24 rounded-card" />
      </div>

      <TableBones columns={4} rows={3} minWidth="560px" />

      <div className="mt-5 border-t border-line pt-4">
        <Skeleton className="h-2.5 w-36 rounded-card" />
        <Skeleton className="mt-2 h-3 w-full max-w-sm rounded-card" />

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="sm:flex-1">
            <Skeleton className="h-2.5 w-16 rounded-card" />
            <Skeleton className="mt-1 h-8 w-full rounded-control" />
          </div>
          <div className="sm:flex-1">
            <Skeleton className="h-2.5 w-16 rounded-card" />
            <Skeleton className="mt-1 h-8 w-full rounded-control" />
          </div>
          <Skeleton className="h-8 w-36 rounded-control" />
        </div>
      </div>
    </section>
  );
}

/** One settings row: copy on the left, the control on the right. */
function RowBones({
  control,
}: {
  control: "toggle" | "segmented" | "input";
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-line py-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="max-w-md flex-1 space-y-1.5">
        <Skeleton className="h-3 w-28 rounded-card" />
        <Skeleton className="h-2.5 w-full max-w-xs rounded-card" />
        <Skeleton className="h-2.5 w-2/3 rounded-card" />
      </div>

      <div className="shrink-0">
        {control === "toggle" ? (
          <Skeleton className="h-5 w-9 rounded-full" />
        ) : null}
        {control === "segmented" ? (
          <Skeleton className="h-6 w-36 rounded-[5px]" />
        ) : null}
        {control === "input" ? (
          <Skeleton className="h-8 w-24 rounded-control" />
        ) : null}
      </div>
    </div>
  );
}

/** Analytics: window switch, trend figures, chart, engagement and leaderboards. */
export function AnalyticsSkeleton() {
  return (
    <div className="mt-8" aria-hidden="true">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-2">
        <Skeleton className="h-2.5 w-52 rounded-card" />

        <div className="flex flex-wrap items-end gap-2">
          {[0, 1].map((field) => (
            <div key={field} className="flex flex-col gap-1">
              <Skeleton className="h-2 w-8 rounded-card" />
              <Skeleton className="h-8 w-28 rounded-control" />
            </div>
          ))}
          <Skeleton className="h-8 w-16 rounded-control" />
        </div>
      </div>

      <div className="mt-6 grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((card) => (
          <div key={card} className="bg-surface p-3 sm:p-4">
            <Skeleton className="h-2.5 w-20 rounded-card" />
            <Skeleton className="mt-2 h-6 w-12 rounded-card" />
            <Skeleton className="mt-2 h-2.5 w-28 rounded-card" />
          </div>
        ))}
      </div>

      <div className="mt-3 grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-3">
        {[0, 1, 2].map((card) => (
          <div key={card} className="bg-surface p-3 sm:p-4">
            <Skeleton className="h-2.5 w-24 rounded-card" />
            <Skeleton className="mt-2 h-5 w-10 rounded-card" />
            <Skeleton className="mt-2 h-2.5 w-28 rounded-card" />
          </div>
        ))}
      </div>

      <div className="mt-10">
        <div className="flex items-center justify-between border-b border-line pb-2">
          <Skeleton className="h-2.5 w-24 rounded-card" />
          <div className="flex items-center gap-3">
            <Skeleton className="h-2.5 w-16 rounded-card" />
            <Skeleton className="h-2.5 w-14 rounded-card" />
          </div>
        </div>

        <div className="mt-4 flex h-40 items-end gap-[3px] border-b border-line">
          {Array.from({ length: 30 }, (_, bar) => (
            <div key={bar} className="flex h-full flex-1 items-end">
              <Skeleton className="h-1/2 w-full rounded-none" />
            </div>
          ))}
        </div>

        <div className="mt-2 flex items-center justify-between">
          <Skeleton className="h-2 w-10 rounded-card" />
          <Skeleton className="h-2 w-10 rounded-card" />
          <Skeleton className="h-2 w-10 rounded-card" />
        </div>
      </div>

      <div className="mt-10">
        <div className="border-b border-line pb-2">
          <Skeleton className="h-2.5 w-28 rounded-card" />
          <Skeleton className="mt-1.5 h-2.5 w-full max-w-sm rounded-card" />
        </div>

        <div className="mt-3 grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((cell) => (
            <div key={cell} className="bg-surface p-3 sm:p-4">
              <Skeleton className="h-2.5 w-24 rounded-card" />
              <Skeleton className="mt-2 h-5 w-10 rounded-card" />
            </div>
          ))}
        </div>
      </div>

      <div className="mt-10 grid gap-8 lg:grid-cols-2">
        {[0, 1].map((column) => (
          <section key={column}>
            <div className="mb-2 border-b border-line pb-2">
              <Skeleton className="h-2.5 w-24 rounded-card" />
            </div>

            <div>
              {[0, 1, 2, 3, 4].map((row) => (
                <div
                  key={row}
                  className="flex items-baseline justify-between gap-4 border-b border-line py-2.5 last:border-b-0"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className="h-3 w-32 rounded-card" />
                    <Skeleton className="h-2.5 w-44 rounded-card" />
                  </div>
                  <Skeleton className="h-2.5 w-12 rounded-card" />
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** Settings: the AI rows, the allow-list, the board defaults and Save. */
export function SettingsSkeleton() {
  return (
    <div className="mt-8 max-w-3xl" aria-hidden="true">
      <section>
        <Skeleton className="h-2.5 w-40 rounded-card" />
        <Skeleton className="mt-1 h-2.5 w-14 rounded-card" />

        <div className="mt-3 border-t border-line">
          <RowBones control="toggle" />
          <RowBones control="segmented" />

          <div className="border-b border-line py-4">
            <Skeleton className="h-3 w-20 rounded-card" />
            <Skeleton className="mt-1.5 h-2.5 w-full max-w-md rounded-card" />

            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <Skeleton className="h-8 w-64 rounded-control" />
              <Skeleton className="h-8 w-24 rounded-control" />
            </div>

            <div className="mt-3 border-t border-line">
              {[0, 1].map((row) => (
                <div
                  key={row}
                  className="flex items-center justify-between gap-3 border-b border-line py-2"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <Skeleton className="h-3 w-32 rounded-card" />
                    <Skeleton className="h-2.5 w-44 rounded-card" />
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <Skeleton className="h-2.5 w-10 rounded-card" />
                    <Skeleton className="h-6 w-16 rounded-control" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="mt-8">
        <Skeleton className="h-2.5 w-16 rounded-card" />

        <div className="mt-3 border-t border-line">
          <RowBones control="segmented" />
          <RowBones control="input" />
        </div>
      </section>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Skeleton className="h-8 w-32 rounded-control" />
      </div>
    </div>
  );
}

/** The door, while the server tells us whether anyone is signed in. */
export function AdminSignInSkeleton() {
  return (
    <div className="flex flex-1 items-center py-14" aria-hidden="true">
      <div className="grid w-full gap-12 lg:grid-cols-[minmax(0,1fr)_360px] lg:gap-16">
        <div className="max-w-lg">
          <Skeleton className="h-2.5 w-32 rounded-card" />
          <Skeleton className="mt-4 h-10 w-64 rounded-card" />

          <div className="mt-5 space-y-2">
            <Skeleton className="h-3.5 w-full max-w-md rounded-card" />
            <Skeleton className="h-3.5 w-3/4 rounded-card" />
          </div>

          <div className="mt-9 border-t border-line">
            {[0, 1, 2].map((row) => (
              <div
                key={row}
                className="flex items-baseline justify-between gap-6 border-b border-line py-3"
              >
                <Skeleton className="h-3 w-20 rounded-card" />
                <Skeleton className="h-2.5 w-40 rounded-card" />
              </div>
            ))}
          </div>

          <Skeleton className="mt-6 h-3 w-48 rounded-card" />
        </div>

        <div>
          <div className="rounded-panel border border-line bg-surface p-5 shadow-card">
            <Skeleton className="h-2.5 w-32 rounded-card" />

            <div className="mt-3 space-y-2">
              <Skeleton className="h-9 w-full rounded-control" />
              <Skeleton className="h-9 w-full rounded-control" />
              <Skeleton className="h-9 w-full rounded-control" />
            </div>

            <Skeleton className="mt-4 h-2.5 w-full rounded-card" />
          </div>
        </div>
      </div>
    </div>
  );
}
