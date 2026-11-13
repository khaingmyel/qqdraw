"use client";

import Lenis from "lenis";
import { useEffect } from "react";

/**
 * Lenis owns the wheel on the landing page, and this component is the only
 * place that knows it.
 *
 * Two things ride on top of the smoothing:
 *
 * - the nav hairline, which is simply how far down the page you are;
 * - every `[data-scene]` element, which gets a `--p` from 0 to 1 as it crosses
 *   the viewport. The scenes themselves are CSS: transforms and opacity are
 *   written from `--p`, so a frame costs one style recalc and no React render.
 *   That is also why `--p` defaults to 1 in CSS — without JS, or with reduced
 *   motion, the page is simply already in its final state.
 */
export function SmoothScroll() {
  useEffect(() => {
    // Reduced motion means no smoothing and no scrub. `--p` is already 1.
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const root = document.documentElement;
    const bar = document.getElementById("page-progress");
    const scenes = Array.from(
      document.querySelectorAll<HTMLElement>("[data-scene]"),
    );
    const last = scenes.map(() => -1);

    let lastBar = -1;

    /** Read every rect, then write: one layout pass per frame. */
    function update() {
      const vh = window.innerHeight;

      if (bar) {
        const max = root.scrollHeight - vh;
        const travelled = max > 0 ? Math.min(1, window.scrollY / max) : 0;
        if (Math.abs(travelled - lastBar) > 0.002) {
          lastBar = travelled;
          bar.style.transform = `scaleX(${travelled.toFixed(4)})`;
        }
      }

      const measured = scenes.map((scene, index) => {
        const rect = scene.getBoundingClientRect();
        // A scene starts moving when its top is 90% down the viewport and is
        // finished after `travel` pixels. Half a screen is short enough that a
        // scene sitting in the middle of the viewport has already completed,
        // which is where the composition needs to be readable.
        const travel = Number(scene.dataset.sceneTravel) || vh * 0.55;
        const progress = (vh * 0.9 - rect.top) / travel;

        return {
          scene,
          index,
          progress: Math.min(1, Math.max(0, progress)),
        };
      });

      for (const { scene, index, progress } of measured) {
        if (Math.abs(progress - last[index]!) < 0.002) continue;
        last[index] = progress;
        scene.style.setProperty("--p", progress.toFixed(3));
      }
    }

    const lenis = new Lenis({
      duration: 1.05,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      wheelMultiplier: 0.9,
    });

    let frame = requestAnimationFrame(function tick(time) {
      lenis.raf(time);
      update();
      frame = requestAnimationFrame(tick);
    });

    // In-page nav ("See how it works") goes through Lenis too, so it eases at
    // the same rate as everything else instead of jumping.
    function onClick(event: MouseEvent) {
      const origin = event.target;
      if (!(origin instanceof Element)) return;

      const anchor = origin.closest<HTMLAnchorElement>('a[href^="#"]');
      // The skip link must move focus, not scroll: leave it to the browser.
      if (!anchor || anchor.hasAttribute("data-skip")) return;

      const hash = anchor.getAttribute("href") ?? "";
      if (hash.length < 2) return;

      let destination: Element | null = null;
      try {
        destination = document.querySelector(hash);
      } catch {
        return;
      }
      if (!(destination instanceof HTMLElement)) return;

      event.preventDefault();
      lenis.scrollTo(destination, { offset: -56, duration: 1.15 });
    }

    document.addEventListener("click", onClick);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("click", onClick);
      lenis.destroy();
    };
  }, []);

  return null;
}
