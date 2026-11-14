"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import {
  ANALYTICS_CONFIGURED,
  setConsent,
  useConsent,
} from "@/lib/analytics";

/**
 * The one question analytics asks, asked once.
 *
 * Nothing is loaded before the answer, so this card is the only place the first
 * yes can be given; /privacy carries the same switch afterwards, because a yes
 * has to be as easy to take back as it was to give.
 *
 * It sits bottom-centre. The board's own chrome owns both bottom corners — the
 * agent dock on the left, the tool cluster on the right — and a card in the
 * middle covers neither. The admin console is skipped: that is the operator's
 * own usage, not the number anybody reads.
 */
export function ConsentBanner() {
  if (!ANALYTICS_CONFIGURED) return null;

  return <Banner />;
}

function Banner() {
  const pathname = usePathname();
  const choice = useConsent();

  // Server snapshot is null, so nothing is rendered on the server at all — and
  // a visitor who answered weeks ago never sees the card.
  if (choice !== null || pathname.startsWith("/admin")) return null;

  return (
    // The frame is transparent to the pointer so the canvas stays usable
    // around it; only the card itself takes clicks.
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-40 flex justify-center">
      <div className="pointer-events-auto w-full max-w-[440px] rounded-panel border border-line bg-glass p-3 shadow-floating backdrop-blur-md">
        <div className="font-mono text-[10px] tracking-[0.08em] text-muted uppercase">
          Analytics
        </div>

        <div className="mt-1.5 text-[11px] leading-relaxed text-secondary">
          May we measure which pages get used? Google Analytics, no advertising
          and no profile — board ids are never sent.{" "}
          <Link
            href="/privacy"
            className="text-ink underline decoration-line-strong underline-offset-2"
          >
            Privacy policy
          </Link>
        </div>

        <div className="mt-2.5 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setConsent("granted");
            }}
            className="h-7 rounded-control bg-ink px-2.5 text-[11px] font-medium text-surface transition-opacity hover:opacity-90"
          >
            Allow analytics
          </button>
          <button
            type="button"
            onClick={() => {
              setConsent("denied");
            }}
            className="h-7 rounded-control border border-line px-2.5 text-[11px] font-medium text-secondary transition-colors hover:border-line-strong hover:text-ink"
          >
            No thanks
          </button>
        </div>
      </div>
    </div>
  );
}
