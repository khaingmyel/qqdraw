/**
 * The one heading each section page shares: an optional uppercase eyebrow, a
 * 24px title and a sentence of context. 32px is the ceiling in the product, and
 * a dashboard section is not the place to spend it.
 */
export function PageHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow?: string;
  title: string;
  description: string;
}) {
  return (
    <section className="max-w-2xl">
      {eyebrow ? (
        <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
          {eyebrow}
        </p>
      ) : null}
      <h1 className={`text-2xl leading-tight font-semibold tracking-tight ${eyebrow ? "mt-3" : ""}`}>
        {title}
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-secondary">{description}</p>
    </section>
  );
}
