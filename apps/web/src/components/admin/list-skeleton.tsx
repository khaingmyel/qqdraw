/** A calm placeholder for a list that is still loading. */
export function ListSkeleton() {
  return (
    <div className="mt-8" aria-hidden="true">
      <div className="h-4 w-40 rounded-card bg-surface-subtle" />
      <div className="mt-4 space-y-2">
        {[0, 1, 2, 3, 4].map((index) => (
          <div
            key={index}
            className="h-11 rounded-card border border-line bg-surface"
          />
        ))}
      </div>
    </div>
  );
}
