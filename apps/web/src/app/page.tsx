import type { Metadata } from "next";
import Link from "next/link";
import "./landing.css";
import { BoardMock, BoardMockCompact } from "@/components/landing/board-mock";
import { CursorScene } from "@/components/landing/cursor-scene";
import { LedgerScene } from "@/components/landing/ledger-scene";
import {
  LandingMotion,
  MaskLines,
  NoScriptReveal,
  Reveal,
  RevealItem,
  SectionHead,
  Stagger,
} from "@/components/landing/reveal";
import { SmoothScroll } from "@/components/landing/smooth-scroll";
import { SiteFooter, type FooterLink } from "@/components/site-footer";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import {
  pageMetadata,
  SITE_DESCRIPTION,
  SITE_NAME,
  SITE_TITLE,
  SITE_URL,
} from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: SITE_TITLE,
  description: SITE_DESCRIPTION,
  path: "/",
});

/**
 * The questions people actually type, answered with what the product
 * guarantees. Rendered for a reader and reused verbatim in the FAQPage
 * structured data, so the markup cannot drift from the page.
 */
const FAQ = [
  {
    question: "Does everyone see what I draw?",
    answer:
      "Yes. Elements merge into the shared room as you draw them. Each person's cursor carries their name and a colour, and presence is keyed by connection — two tabs are two cursors, and a closed tab disappears without taking the person with it.",
  },
  {
    question: "Do I have to save?",
    answer:
      "No. There is no save button. Changes flush to the cloud on a short debounce, so a reload rebuilds the scene exactly as it was left.",
  },
  {
    question: "Who can open my board?",
    answer:
      "A new board is private: you and the members you invite, by email address — the invitee doesn't need an account yet; the link creates one at sign-in. Make it public and anyone holding the link can open it, no account needed.",
  },
  {
    question: "Do I need an account?",
    answer:
      "To own a board, yes — sign in with Google. A public board can be drawn on without one.",
  },
];

/**
 * What this page is, for a machine that has to answer "what is qqdraw?".
 *
 * Only what the page itself says: no ratings, no prices, no company details,
 * because none of those are true here yet. Static and hand-written, so there is
 * no user input to escape.
 */
const STRUCTURED_DATA = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebApplication",
      name: SITE_NAME,
      url: SITE_URL,
      description: SITE_DESCRIPTION,
      applicationCategory: "DesignApplication",
      operatingSystem: "Web browser",
      featureList: [
        "A shared canvas where everyone sees each other's cursors, named and coloured",
        "Sticky notes, freehand drawing, text, arrows, frames and images",
        "Boards save to the cloud as you draw, with no save button",
      ],
    },
    {
      "@type": "FAQPage",
      mainEntity: FAQ.map((entry) => ({
        "@type": "Question",
        name: entry.question,
        acceptedAnswer: { "@type": "Answer", text: entry.answer },
      })),
    },
  ],
};

const KEPT = [
  {
    term: "Toolset",
    detail: "Rectangles, freehand, text, arrows, frames and images.",
  },
  {
    term: "Scene model",
    detail: "Elements, versions and fractional indices, unchanged.",
  },
  {
    term: "Merge rule",
    detail: "Last write wins by version, then by nonce.",
  },
];

const CHANGED = [
  {
    term: "Chrome and icons",
    detail: "Our own toolbar, inspector and presence chips.",
  },
  {
    term: "Minimap and follow",
    detail: "See the whole board, or ride someone\u2019s viewport.",
  },
  {
    term: "Canvas backgrounds",
    detail: "Plain, dots, or ruled, remembered per board.",
  },
  {
    term: "Watch build",
    detail: "The fork compiles into this app while you edit it.",
  },
];

/** The page's own sections, in order — what the footer offers to jump back to. */
const SECTIONS: readonly FooterLink[] = [
  { href: "#collaboration", label: "How it works" },
  { href: "#persistence", label: "Saving" },
  { href: "#fork", label: "The fork" },
  { href: "#links", label: "Opening a board" },
  { href: "#questions", label: "Questions" },
];

const PRODUCT: readonly FooterLink[] = [
  { href: "/boards", label: "Your boards" },
  { href: "/local", label: "Draw without an account" },
];

export default function LandingPage() {
  return (
    <LandingMotion>
      <div className="bg-canvas">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
        />
        <SmoothScroll />
        <NoScriptReveal />

        <a
          href="#main"
          data-skip
          className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-ink focus:px-3 focus:py-1.5 focus:text-xs focus:text-surface"
        >
          Skip to content
        </a>

        <header className="sticky top-0 z-40 border-b border-line bg-glass backdrop-blur">
          <div className="mx-auto flex h-12 w-full max-w-6xl items-center justify-between gap-4 px-5">
            <Link href="/" className="flex items-center gap-2">
              <span className="grid size-5 place-items-center rounded-card bg-ink text-[10px] font-semibold text-surface">
                Q
              </span>
              <span className="text-[13px] font-medium tracking-tight">
                qqdraw
              </span>
            </Link>

            <div className="flex items-center gap-2">
              <ThemeToggle />
              <Link
                href="/boards"
                className="flex h-7 items-center rounded-control bg-ink px-3 text-xs font-medium text-surface transition-opacity hover:opacity-90"
              >
                Open qqdraw
              </Link>
            </div>
          </div>

          <span
            id="page-progress"
            className="absolute inset-x-0 -bottom-px h-px bg-ink"
            aria-hidden="true"
          />
        </header>

        <main id="main">
          {/* Hero ------------------------------------------------------------ */}
          <section className="mx-auto grid w-full max-w-6xl items-center gap-12 px-5 pt-14 pb-20 lg:grid-cols-12 lg:gap-10 lg:pt-20 lg:pb-24">
            <Stagger
              trigger="mount"
              gap={0.08}
              delay={0.05}
              className="lg:col-span-5"
            >
              <RevealItem>
                <p className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase">
                  Multiplayer mood board
                </p>
              </RevealItem>

              <h1 className="mt-5 text-[clamp(2.5rem,5vw,4rem)] leading-[0.95] font-semibold tracking-[-0.035em]">
                <MaskLines
                  lines={["Pin it once.", "Everyone sees it."]}
                  delay={0.12}
                />
              </h1>

              <RevealItem>
                <p className="mt-6 max-w-[42ch] text-[15px] leading-relaxed text-secondary">
                  References, screenshots and scribbles on one canvas, with
                  everybody&rsquo;s cursor in the room. qqdraw is a mood board
                  that people use at the same time, not a folder they take turns
                  in.
                </p>
              </RevealItem>

              <RevealItem className="mt-8 flex flex-wrap items-center gap-2.5">
                <Link
                  href="/boards"
                  className="flex h-9 items-center rounded-control bg-ink px-4 text-[13px] font-medium text-surface transition-opacity hover:opacity-90"
                >
                  Start a board
                </Link>
                <a
                  href="#collaboration"
                  className="flex h-9 items-center rounded-control border border-line bg-surface px-4 text-[13px] font-medium transition-colors hover:border-line-strong"
                >
                  See how it works
                </a>
              </RevealItem>

              {/* A third button wrapped onto its own row at 1024 and pushed the
                  hero past the fold, so the path that skips accounts is a link:
                  it is the least common of the three, not a third destination. */}
              <RevealItem className="mt-3.5">
                <Link
                  href="/local"
                  className="text-[12px] text-secondary underline decoration-line-strong underline-offset-2 transition-colors hover:text-ink"
                >
                  or draw without an account
                </Link>
              </RevealItem>

              <RevealItem>
                <dl className="mt-10 grid max-w-xs grid-cols-2 gap-px overflow-hidden rounded-card border border-line bg-line">
                  <div className="bg-canvas p-3">
                    <dt className="font-mono text-[10px] text-muted">
                      snapshot flush
                    </dt>
                    <dd className="mt-1 font-mono text-base tabular-nums">
                      1.5s
                    </dd>
                  </div>
                  <div className="bg-canvas p-3">
                    <dt className="font-mono text-[10px] text-muted">
                      accounts to join a public board
                    </dt>
                    <dd className="mt-1 font-mono text-base tabular-nums">0</dd>
                  </div>
                </dl>
              </RevealItem>
            </Stagger>

            <div className="lg:col-span-7">
              <div className="hidden sm:block">
                <BoardMock />
              </div>
              <div className="sm:hidden">
                <BoardMockCompact />
              </div>
            </div>
          </section>

          {/* 01 Collaboration ------------------------------------------------- */}
          <section
            id="collaboration"
            className="scroll-mt-16 border-t border-line"
          >
            <div className="mx-auto w-full max-w-6xl px-5 py-20 lg:py-28">
              <SectionHead
                index="01"
                label="Collaboration"
                note="presence / per connection"
              />

              <div className="mt-10 grid gap-10 lg:grid-cols-12 lg:gap-12">
                <Stagger className="lg:col-span-5">
                  <RevealItem>
                    <h2 className="text-[clamp(1.6rem,2.6vw,2.25rem)] leading-[1.08] font-semibold tracking-[-0.025em]">
                      Cursors carry a name and a colour.
                    </h2>
                  </RevealItem>

                  <RevealItem>
                    <p className="mt-5 max-w-[46ch] text-[14px] leading-relaxed text-secondary">
                      Presence is keyed by connection, not by account, so two
                      tabs are two cursors and a closed tab disappears without
                      taking the person with it.
                    </p>
                  </RevealItem>
                  <RevealItem>
                    <p className="mt-4 max-w-[46ch] text-[14px] leading-relaxed text-secondary">
                      Each colour is derived from the person&rsquo;s id, so it
                      is the same on every machine. The tool they have selected
                      rides along with the pointer: you can tell a note from a
                      pan before anything is drawn.
                    </p>
                  </RevealItem>
                </Stagger>

                <Reveal delay={0.15} className="lg:col-span-7">
                  <CursorScene />
                </Reveal>
              </div>
            </div>
          </section>

          {/* 02 Persistence --------------------------------------------------- */}
          <section
            id="persistence"
            className="scroll-mt-16 border-t border-line"
          >
            <div className="mx-auto w-full max-w-6xl px-5 py-20 lg:py-28">
              <SectionHead
                index="02"
                label="Persistence"
                note="last write wins / tombstones"
              />

              <div className="mt-10 grid gap-10 lg:grid-cols-12 lg:gap-12">
                {/* Mirrored against section 01 so the page does not settle into
                  one column rhythm. DOM order still reads text first. */}
                <Stagger className="lg:order-2 lg:col-span-5">
                  <RevealItem>
                    <h2 className="text-[clamp(1.6rem,2.6vw,2.25rem)] leading-[1.08] font-semibold tracking-[-0.025em]">
                      The board is the file.
                    </h2>
                  </RevealItem>

                  <RevealItem>
                    <p className="mt-5 max-w-[46ch] text-[14px] leading-relaxed text-secondary">
                      There is no save button. Elements merge into the room and
                      flush to the cloud on a short debounce, so a reload
                      rebuilds the scene exactly as it was left.
                    </p>
                  </RevealItem>
                  <RevealItem>
                    <p className="mt-4 max-w-[46ch] text-[14px] leading-relaxed text-secondary">
                      Conflicts resolve by version and nonce, and deletions stay
                      as tombstones. A client holding a stale copy converges
                      with the room instead of resurrecting what someone
                      removed.
                    </p>
                  </RevealItem>
                </Stagger>

                <Reveal delay={0.15} className="lg:order-1 lg:col-span-7">
                  <LedgerScene />
                </Reveal>
              </div>
            </div>
          </section>

          {/* 03 Fork ---------------------------------------------------------- */}
          <section id="fork" className="scroll-mt-16 border-t border-line">
            <div className="mx-auto w-full max-w-6xl px-5 py-20 lg:py-28">
              <SectionHead
                index="03"
                label="The fork"
                note="excalidraw / vendored"
              />

              <div className="mt-10 grid gap-8 lg:grid-cols-12 lg:gap-12">
                <Stagger className="lg:col-span-5">
                  <RevealItem>
                    <h2 className="text-[clamp(1.6rem,2.6vw,2.25rem)] leading-[1.08] font-semibold tracking-[-0.025em]">
                      Built on Excalidraw, then bent.
                    </h2>
                  </RevealItem>
                  <RevealItem>
                    <p className="mt-5 max-w-[46ch] text-[14px] leading-relaxed text-secondary">
                      qqdraw is a fork, not a wrapper. Upstream&rsquo;s toolset
                      and scene model stay as they are; the parts a mood board
                      needs are replaced. The fork is vendored in this
                      repository and built with its own toolchain, so upstream
                      can still be merged in.
                    </p>
                  </RevealItem>
                </Stagger>

                <Stagger gap={0.06} delay={0.1} className="lg:col-span-7">
                  <RevealItem className="grid gap-px overflow-hidden rounded-card border border-line bg-line sm:grid-cols-2">
                    <div className="bg-canvas p-5">
                      <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
                        Kept from upstream
                      </p>
                      <ul className="mt-4 space-y-3.5">
                        {KEPT.map((item) => (
                          <li key={item.term}>
                            <RevealItem>
                              <p className="text-[13px] font-medium">
                                {item.term}
                              </p>
                              <p className="mt-0.5 text-[12px] leading-relaxed text-secondary">
                                {item.detail}
                              </p>
                            </RevealItem>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="bg-canvas p-5">
                      <p className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
                        Changed for qqdraw
                      </p>
                      <ul className="mt-4 space-y-3.5">
                        {CHANGED.map((item) => (
                          <li key={item.term}>
                            <RevealItem>
                              <p className="text-[13px] font-medium">
                                {item.term}
                              </p>
                              <p className="mt-0.5 text-[12px] leading-relaxed text-secondary">
                                {item.detail}
                              </p>
                            </RevealItem>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </RevealItem>
                </Stagger>
              </div>
            </div>
          </section>

          {/* 04 Links --------------------------------------------------------- */}
          <section id="links" className="scroll-mt-16 border-t border-line">
            <div className="mx-auto w-full max-w-6xl px-5 py-20 lg:py-28">
              <SectionHead
                index="04"
                label="Opening a board"
                note="link / invite"
              />

              <div className="mt-10 grid gap-10 lg:grid-cols-12 lg:gap-12">
                <Stagger className="lg:col-span-7">
                  <RevealItem>
                    <h2 className="text-[clamp(1.6rem,2.6vw,2.25rem)] leading-[1.08] font-semibold tracking-[-0.025em]">
                      Send a link. You choose who draws.
                    </h2>
                  </RevealItem>

                  <RevealItem>
                    <p className="mt-5 max-w-[52ch] text-[14px] leading-relaxed text-secondary">
                      A board starts private: only you and the people you invite
                      can open it. Make it public and the link becomes the
                      invitation — guests open it, get a name and a colour, and
                      draw immediately: no account, no email, no waiting.
                    </p>
                  </RevealItem>
                  <RevealItem>
                    <p className="mt-4 max-w-[52ch] text-[14px] leading-relaxed text-secondary">
                      Leave it private and the link is not enough: only you and
                      the accounts you invite can open it, and the board answers
                      &ldquo;not found&rdquo; to everyone else.
                    </p>
                  </RevealItem>
                </Stagger>

                <Stagger gap={0.08} delay={0.15} className="lg:col-span-5">
                  <dl className="border-t border-line">
                    {[
                      ["Private", "the default — owner and invitees"],
                      ["Public", "anyone with the link"],
                      ["Guests", "no account on public boards"],
                    ].map(([term, detail]) => (
                      <RevealItem
                        key={term}
                        className="flex items-baseline justify-between gap-6 border-b border-line py-3"
                      >
                        <dt className="text-[13px] font-medium">{term}</dt>
                        <dd className="text-right font-mono text-[11px] text-muted">
                          {detail}
                        </dd>
                      </RevealItem>
                    ))}
                  </dl>
                </Stagger>
              </div>
            </div>
          </section>

          {/* Questions -------------------------------------------------------- */}
          <section id="questions" className="scroll-mt-16 border-t border-line">
            <div className="mx-auto w-full max-w-6xl px-5 py-20 lg:py-28">
              <SectionHead index="05" label="Questions" note="answers" />

              <div className="mt-10 grid gap-10 lg:grid-cols-12 lg:gap-12">
                <Stagger className="lg:col-span-5">
                  <RevealItem>
                    <h2 className="text-[clamp(1.6rem,2.6vw,2.25rem)] leading-[1.08] font-semibold tracking-[-0.025em]">
                      The things people ask before they open a board.
                    </h2>
                  </RevealItem>

                  <RevealItem>
                    <p className="mt-5 max-w-[40ch] text-[14px] leading-relaxed text-secondary">
                      Short answers, because the product is small: a board, the
                      people on it, and no save button.
                    </p>
                  </RevealItem>
                </Stagger>

                <Stagger gap={0.08} delay={0.1} className="lg:col-span-7">
                  <dl className="border-t border-line">
                    {FAQ.map((entry) => (
                      <RevealItem
                        key={entry.question}
                        className="border-b border-line py-5"
                      >
                        <dt className="text-[15px] font-medium tracking-[-0.01em]">
                          {entry.question}
                        </dt>
                        <dd className="mt-2 max-w-[56ch] text-[14px] leading-relaxed text-secondary">
                          {entry.answer}
                        </dd>
                      </RevealItem>
                    ))}
                  </dl>
                </Stagger>
              </div>
            </div>
          </section>

          {/* Close ------------------------------------------------------------ */}
          <section className="border-t border-line bg-ink text-surface">
            <Stagger
              gap={0.1}
              className="mx-auto w-full max-w-6xl px-5 py-24 lg:py-32"
            >
              <RevealItem>
                <h2 className="max-w-[18ch] text-[clamp(2rem,4.4vw,3.5rem)] leading-[0.98] font-semibold tracking-[-0.035em]">
                  Start with an empty board.
                </h2>
              </RevealItem>
              <RevealItem>
                <p className="mt-6 max-w-[46ch] text-[14px] leading-relaxed opacity-70">
                  It opens in the browser. Everything you draw is saved as you
                  go, and the people you invite draw in the same room.
                </p>
              </RevealItem>
              <RevealItem className="mt-9">
                <Link
                  href="/boards"
                  className="inline-flex h-10 items-center rounded-control bg-surface px-5 text-[13px] font-medium text-ink transition-opacity hover:opacity-90"
                >
                  Open qqdraw
                </Link>
              </RevealItem>
            </Stagger>
          </section>
        </main>

        <SiteFooter product={PRODUCT} sections={SECTIONS} />
      </div>
    </LandingMotion>
  );
}
