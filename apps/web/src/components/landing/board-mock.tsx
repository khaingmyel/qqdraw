import type { ReactNode } from "react";
import { Cursor } from "./cursor";

const SWATCHES = [
  { label: "Paper 50", hex: "#F6F5F2", ink: "#111111" },
  { label: "Stone 200", hex: "#E2E0D8", ink: "#111111" },
  { label: "Warm Gray 400", hex: "#9E9C93", ink: "#F6F5F2" },
  { label: "Graphite 600", hex: "#52514C", ink: "#F6F5F2" },
  { label: "Anodized 800", hex: "#222220", ink: "#F6F5F2" },
  { label: "Carbon 900", hex: "#0D0D0D", ink: "#F6F5F2" },
];

/**
 * Every size inside the mock is a fraction of its own width (`cqw`), so the
 * whole board scales as one picture between the tablet and desktop hero widths
 * instead of reflowing. Text is small on purpose: it is a photograph of a
 * working board, not a page.
 */
function Card({
  title,
  meta,
  selected,
  className,
  children,
  subtle,
}: {
  title: string;
  meta: string;
  selected?: boolean;
  className: string;
  children: ReactNode;
  subtle?: boolean;
}) {
  return (
    <div
      data-card
      className={`absolute flex flex-col rounded-card border bg-surface shadow-card ${
        selected ? "border-ink" : "border-line"
      } ${className}`}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-line px-[1.6cqw] py-[0.9cqw]">
        <span className="truncate text-[1.5cqw] text-secondary">{title}</span>
        <span className="font-mono text-[1.2cqw] text-muted">{meta}</span>
      </div>

      <div
        className={`min-h-0 flex-1 overflow-hidden ${subtle ? "bg-surface-subtle" : ""}`}
      >
        {children}
      </div>

      {selected ? (
        <>
          <span className="absolute -top-[3px] -left-[3px] size-[5px] border border-ink bg-surface" />
          <span className="absolute -top-[3px] -right-[3px] size-[5px] border border-ink bg-surface" />
          <span className="absolute -bottom-[3px] -left-[3px] size-[5px] border border-ink bg-surface" />
          <span className="absolute -right-[3px] -bottom-[3px] size-[5px] border border-ink bg-surface" />
          <span className="absolute -bottom-[18px] left-1/2 -translate-x-1/2 rounded-[3px] bg-ink px-1.5 py-[2px] font-mono text-[9px] whitespace-nowrap text-surface tabular-nums">
            312 × 248
          </span>
        </>
      ) : null}
    </div>
  );
}

function ToolbarGlyph({ path }: { path: string }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  );
}

const TOOLS: { path: string; active?: boolean }[] = [
  { path: "M5 3l7 12 1.6-4.4L18 9z", active: true },
  { path: "M3 12h18M12 3v18" },
  { path: "M6 5h8l4 4v10H6zM14 5v4h4" },
  { path: "M5 6h14M12 6v13" },
  { path: "M7 12h10M9 10a3 3 0 100 4M15 10a3 3 0 110 4" },
];

function Toolbar() {
  return (
    <div className="absolute bottom-[4%] left-1/2 flex h-7 -translate-x-1/2 items-center gap-0.5 rounded-[6px] border border-line bg-glass px-1 shadow-floating backdrop-blur-sm">
      {TOOLS.map((tool, index) => (
        <span
          key={index}
          className={`grid size-5 place-items-center rounded-[4px] ${
            tool.active ? "bg-ink text-surface" : "text-secondary"
          }`}
        >
          <ToolbarGlyph path={tool.path} />
        </span>
      ))}
      <span className="mx-1 h-3 w-px bg-line" />
      <span className="px-1 font-mono text-[9px] text-secondary tabular-nums">
        100%
      </span>
    </div>
  );
}

function Minimap() {
  return (
    <div className="absolute right-[3%] bottom-[4%] w-[16%] rounded-[3px] border border-line bg-surface p-[0.7cqw] shadow-card">
      <div className="relative aspect-[3/2] w-full bg-surface-subtle">
        <span className="absolute top-[16%] left-[10%] h-[30%] w-[36%] border border-line-strong" />
        <span className="absolute top-[52%] left-[54%] h-[22%] w-[30%] border border-line-strong" />
        <span className="absolute top-[10%] left-[6%] h-[76%] w-[80%] border border-ink" />
      </div>
    </div>
  );
}

/** The full board, from `sm` up. */
export function BoardMock() {
  return (
    <div className="board-mock relative aspect-[16/11] w-full overflow-hidden rounded-panel border border-line bg-canvas shadow-floating">
      <div
        className="grid-surface absolute inset-0 opacity-80"
        aria-hidden="true"
      />

      <Card
        title="Typography specimen"
        meta="type"
        selected
        className="top-[8%] left-[4%] h-[46%] w-[36%]"
      >
        <div className="flex h-full flex-col justify-between p-[2cqw]">
          <div className="flex items-baseline justify-between">
            <span className="text-[7.5cqw] leading-none font-semibold tracking-[-0.04em]">
              Aa
            </span>
            <span className="text-right font-mono text-[1.2cqw] leading-[1.7] text-muted">
              <span className="block">Inter Display</span>
              <span className="block">600 / −0.03em</span>
            </span>
          </div>

          <div>
            <p className="text-[2.2cqw] leading-snug font-semibold tracking-[-0.02em]">
              Form follows quiet function.
            </p>
            <div className="mt-[1.2cqw] flex items-center justify-between border-t border-line pt-[0.9cqw] font-mono text-[1.15cqw] text-secondary">
              <span>ABCDEFGHIJKLMNOPQRSTUVWXYZ</span>
              <span>0123456789</span>
            </div>
          </div>
        </div>
      </Card>

      <Card
        title="Surface ramp"
        meta="6"
        className="top-[5%] left-[43%] h-[50%] w-[20%]"
      >
        <div className="flex h-full flex-col gap-[0.7cqw] p-[1.2cqw]">
          {SWATCHES.map((swatch) => (
            <div
              key={swatch.hex}
              className="flex flex-1 items-center justify-between rounded-[1px] px-[1cqw]"
              style={{ backgroundColor: swatch.hex, color: swatch.ink }}
            >
              <span className="truncate text-[1.3cqw] font-medium">
                {swatch.label}
              </span>
              <span className="font-mono text-[1.1cqw] opacity-70">
                {swatch.hex.slice(1)}
              </span>
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="Light study 04"
        meta="4:3"
        className="top-[9%] left-[66%] h-[40%] w-[30%]"
      >
        <svg
          viewBox="0 0 300 200"
          preserveAspectRatio="none"
          className="h-full w-full"
          aria-hidden="true"
        >
          <rect width="300" height="200" fill="var(--ds-surface-subtle)" />
          <polygon points="150,0 300,0 300,200 96,200" fill="var(--ds-surface-active)" />
          <rect x="80" y="0" width="20" height="200" fill="var(--ds-surface)" />
          <polygon points="100,30 232,100 232,158 100,122" fill="var(--ds-canvas)" opacity="0.9" />
          <line x1="0" y1="68" x2="300" y2="68" stroke="var(--ds-border)" strokeWidth="1" />
          <line x1="0" y1="134" x2="300" y2="134" stroke="var(--ds-border)" strokeWidth="1" />
        </svg>
      </Card>

      <Card
        title="Direction note"
        meta="note"
        subtle
        className="top-[60%] left-[8%] h-[30%] w-[30%]"
      >
        <div className="flex h-full flex-col justify-between p-[1.8cqw]">
          <p className="text-[1.55cqw] leading-relaxed">
            Keep borders at 1px. Let alignment carry the board.
          </p>
          <span className="font-mono text-[1.15cqw] text-muted">
            Ada · 2 min ago
          </span>
        </div>
      </Card>

      <Cursor
        id="ada"
        name="Ada"
        tool="note"
        className="top-[54%] left-[41%]"
      />
      <Cursor
        id="bo"
        name="Bo"
        tool="pan"
        className="top-[33%] left-[63%]"
      />

      <Toolbar />
      <Minimap />
    </div>
  );
}

/**
 * The phone hero. The full mock's text would fall under 6px at this width, so
 * the board becomes a close crop of one card instead of a scaled-down poster.
 */
export function BoardMockCompact() {
  return (
    <div className="relative h-[300px] w-full overflow-hidden rounded-panel border border-line bg-canvas shadow-floating">
      <div className="grid-surface absolute inset-0 opacity-80" aria-hidden="true" />

      <div className="absolute inset-x-[7%] top-[11%] flex flex-col rounded-card border border-ink bg-surface shadow-card">
        <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
          <span className="text-[11px] text-secondary">Typography specimen</span>
          <span className="font-mono text-[10px] text-muted">type</span>
        </div>
        <div className="flex items-baseline justify-between px-3 pt-3">
          <span className="text-5xl leading-none font-semibold tracking-[-0.04em]">
            Aa
          </span>
          <span className="text-right font-mono text-[9px] leading-[1.7] text-muted">
            <span className="block">Inter Display</span>
            <span className="block">600 / −0.03em</span>
          </span>
        </div>
        <p className="px-3 pt-4 text-sm leading-snug font-semibold tracking-[-0.02em]">
          Form follows quiet function.
        </p>
        <div className="mx-3 mt-3 mb-3 flex items-center justify-between border-t border-line pt-2 font-mono text-[9px] text-secondary">
          <span>ABCDEFGHIJKLMNOPQRSTUVWXYZ</span>
          <span>0123456789</span>
        </div>
      </div>

      <Cursor id="ada" name="Ada" tool="note" className="top-[62%] left-[52%]" />
      <Cursor id="bo" name="Bo" tool="pan" className="top-[38%] left-[8%]" />

      <Toolbar />
    </div>
  );
}
