import { describe, expect, test } from "bun:test";
import type { SceneElement } from "@qqdraw/shared";
import { ElementReveal } from "./reveal";

/**
 * Reveal runs on real timers, so a test waits for the delivered count rather
 * than guessing a duration. The step is 1 ms, which still hands elements over
 * one tick at a time for a small batch.
 */
const STEP_MS = 1;

function el(id: string, containerId?: string): SceneElement {
  return {
    id,
    ...(containerId ? { containerId } : {}),
  } as unknown as SceneElement;
}

async function waitFor(predicate: () => boolean, timeout = 1000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error("timed out");
    await Bun.sleep(2);
  }
}

function revealTo() {
  const delivered: string[] = [];
  const reveal = new ElementReveal(
    (elements) => delivered.push(...elements.map((element) => String(element.id))),
    STEP_MS,
  );
  return { reveal, delivered };
}

describe("ElementReveal", () => {
  test("hands a batch over in the order it was built", async () => {
    const { reveal, delivered } = revealTo();
    reveal.push([el("node"), el("label"), el("edge")]);

    await waitFor(() => delivered.length === 3);
    expect(delivered).toEqual(["node", "label", "edge"]);
  });

  test("pushing nothing schedules nothing", async () => {
    const { reveal, delivered } = revealTo();
    reveal.push([]);

    await Bun.sleep(20);
    expect(delivered).toEqual([]);
  });

  test("dropping a shape also drops the label bound to it", async () => {
    const { reveal, delivered } = revealTo();
    reveal.push([el("a"), el("label-a", "a"), el("b")]);

    // Undo lands before the first tick: the shape and its label must not paint.
    reveal.drop(new Set(["a"]));

    await waitFor(() => delivered.length === 1);
    expect(delivered).toEqual(["b"]);
  });

  test("dropping ids that are not queued changes nothing", async () => {
    const { reveal, delivered } = revealTo();
    reveal.push([el("a")]);

    reveal.drop(new Set(["nope"]));

    await waitFor(() => delivered.length === 1);
    expect(delivered).toEqual(["a"]);
  });

  test("discard drops the whole backlog", async () => {
    const { reveal, delivered } = revealTo();
    reveal.push([el("a"), el("b"), el("c")]);

    reveal.discard();

    await Bun.sleep(20);
    expect(delivered).toEqual([]);
  });
});
