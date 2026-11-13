"use client";

import {
  MotionConfig,
  motion,
  stagger,
  type HTMLMotionProps,
  type Variants,
} from "motion/react";
import type { ReactNode } from "react";

/**
 * The landing page's one motion vocabulary: things rise a few pixels into place
 * as they enter the viewport, once, on the same curve the CSS scenes use.
 *
 * Every element here is server-rendered in its hidden state, so two escape
 * hatches keep the page whole:
 *
 * - `reducedMotion="user"` drops the transforms (opacity still settles, which
 *   is a fade, not movement);
 * - `NoScriptReveal` forces everything visible when JavaScript never runs.
 */

export const EASE_OUT = [0.16, 1, 0.3, 1] as const;

const VIEWPORT = {
  once: true,
  amount: 0.25,
  margin: "0px 0px -8% 0px",
} as const;

export const rise: Variants = {
  hidden: { opacity: 0, y: 14 },
  // `custom` is an optional extra delay; inside a `Stagger` it is left unset so
  // the parent's stagger decides the timing.
  shown: (delay?: number) => ({
    opacity: 1,
    y: 0,
    transition: { duration: 0.7, ease: EASE_OUT, ...(delay ? { delay } : {}) },
  }),
};

export function LandingMotion({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/** Without JS, nothing would ever leave its initial state. */
export function NoScriptReveal() {
  return (
    <noscript>
      <style>{`[data-reveal]{opacity:1!important;transform:none!important}`}</style>
    </noscript>
  );
}

type RevealProps = HTMLMotionProps<"div"> & { delay?: number };

/** One block rising into place when it scrolls into view. */
export function Reveal({ delay = 0, children, ...rest }: RevealProps) {
  return (
    <motion.div
      data-reveal
      initial="hidden"
      whileInView="shown"
      viewport={VIEWPORT}
      variants={rise}
      custom={delay}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

type StaggerProps = HTMLMotionProps<"div"> & {
  gap?: number;
  delay?: number;
  /** `view` waits for the viewport; `mount` plays immediately (the hero). */
  trigger?: "view" | "mount";
};

/** A container whose `RevealItem` children arrive one after another. */
export function Stagger({
  gap = 0.07,
  delay = 0,
  trigger = "view",
  children,
  ...rest
}: StaggerProps) {
  const play =
    trigger === "mount"
      ? { animate: "shown" }
      : { whileInView: "shown", viewport: VIEWPORT };

  return (
    <motion.div
      initial="hidden"
      {...play}
      variants={{
        hidden: {},
        shown: {
          transition: { delayChildren: stagger(gap, { startDelay: delay }) },
        },
      }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}

export function RevealItem({ children, ...rest }: HTMLMotionProps<"div">) {
  return (
    <motion.div data-reveal variants={rise} {...rest}>
      {children}
    </motion.div>
  );
}

/**
 * A section's index rule: the hairline draws left to right and the labels
 * follow it, like a ruler being laid down before the content.
 */
export function SectionHead({
  index,
  label,
  note,
}: {
  index: string;
  label: string;
  note: string;
}) {
  return (
    <motion.div
      className="relative flex items-baseline justify-between gap-6 pb-3"
      initial="hidden"
      whileInView="shown"
      viewport={VIEWPORT}
    >
      <motion.span
        data-reveal
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-px origin-left bg-line"
        variants={{
          hidden: { scaleX: 0 },
          shown: {
            scaleX: 1,
            transition: { duration: 1.1, ease: EASE_OUT },
          },
        }}
      />
      <motion.p
        data-reveal
        className="font-mono text-[11px] tracking-[0.08em] text-muted uppercase"
        variants={fade(0.15)}
      >
        {index} &mdash; {label}
      </motion.p>
      <motion.p
        data-reveal
        className="hidden font-mono text-[10px] text-muted sm:block"
        variants={fade(0.45)}
      >
        {note}
      </motion.p>
    </motion.div>
  );
}

/**
 * A headline whose lines slide up out of their own baseline, each clipped by
 * its line box. Under reduced motion the transform is skipped and the lines are
 * simply there.
 */
export function MaskLines({
  lines,
  delay = 0,
}: {
  lines: string[];
  delay?: number;
}) {
  return lines.map((line, index) => (
    // The padding gives descenders room inside the clip; the negative margin
    // gives the line height back.
    <span key={line} className="-mb-[0.12em] block overflow-hidden pb-[0.12em]">
      <motion.span
        data-reveal
        className="block"
        initial={{ y: "105%" }}
        animate={{ y: 0 }}
        transition={{
          duration: 0.9,
          ease: EASE_OUT,
          delay: delay + index * 0.09,
        }}
      >
        {line}
      </motion.span>
    </span>
  ));
}

function fade(delay: number): Variants {
  return {
    hidden: { opacity: 0 },
    shown: {
      opacity: 1,
      transition: { duration: 0.6, delay, ease: "easeOut" },
    },
  };
}
