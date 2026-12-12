"use client";

import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import type { SceneElement, SceneFile } from "@qqdraw/shared";
import {
  recognizeSelection,
  requestRecognition,
  type RecognitionDraft,
} from "@/lib/recognition";
import type { StageHandle, StageSelection } from "./excalidraw-stage";

/** How long a failure stays on screen before the pill goes quiet again. */
const ERROR_LINGER_MS = 6_000;

/** Which action is spending a model call, so each narrates its own progress. */
type Busy = "cleanup" | "graph" | null;

/**
 * The floating buttons' shared shape, so the two read as one row and dim the
 * same way whichever one is working.
 */
const ACTION_BUTTON =
  "pointer-events-auto inline-flex h-7 items-center justify-center rounded-control border border-line bg-glass px-3 text-xs text-secondary shadow-floating backdrop-blur-md transition-colors hover:bg-surface-active hover:text-ink disabled:cursor-progress disabled:text-muted disabled:hover:bg-glass disabled:hover:text-muted";

/** One picture from a recognition answer, sized in scene units. */
type PreviewImage = {
  src: string;
  width: number | undefined;
  height: number | undefined;
  alt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The `role` a recognition element advertises, or undefined.
 *
 * `SceneElement` is an open record, so every hop is narrowed rather than cast: an
 * answer from a newer or older server reads as "no role" instead of throwing
 * inside render.
 */
function recognitionRole(element: SceneElement): unknown {
  const custom = element.customData;
  if (!isRecord(custom)) return undefined;
  const scoped = custom.qqdraw;
  if (!isRecord(scoped)) return undefined;
  const recognition = scoped.recognition;
  if (!isRecord(recognition)) return undefined;
  return recognition.role;
}

/**
 * The image element for one role, joined to the file that holds its bytes.
 *
 * The size comes from the element, which the server already laid out; the bytes
 * come from `files`, because the element only points at them by id.
 */
function findPreviewImage(
  elements: SceneElement[],
  files: SceneFile[],
  role: "equation" | "plot",
  alt: string,
): PreviewImage | null {
  for (const element of elements) {
    if (element.type !== "image") continue;
    if (recognitionRole(element) !== role) continue;

    const fileId = element.fileId;
    if (typeof fileId !== "string") continue;

    const file = files.find((candidate) => candidate.id === fileId);
    if (!file) continue;

    return {
      src: file.dataURL,
      width: typeof element.width === "number" ? element.width : undefined,
      height: typeof element.height === "number" ? element.height : undefined,
      alt,
    };
  }
  return null;
}

/**
 * Whether the selection in hand is still the one a request was started from.
 * Compared by ids, not bounds, because the ink is what an answer describes.
 */
function sameInk(
  current: StageSelection | null,
  captured: StageSelection,
): boolean {
  if (current === null) return false;
  if (current.elementIds.length !== captured.elementIds.length) return false;
  return captured.elementIds.every((id) => current.elementIds.includes(id));
}

/**
 * The API client throws `ApiError` carrying the route's own words
 * (`not-recognised`, `model-unavailable`, …); say those. Never log the crop.
 */
function failureMessage(failure: unknown): string {
  return failure instanceof Error && failure.message.length > 0
    ? failure.message
    : "That selection could not be read.";
}

/**
 * What a person can do to a selection the blackboard can read: clean it up, or
 * read it as an equation first.
 *
 * Not a toolbar and not a panel — it is chrome that exists only while it can
 * act, so a selection of text or a shape gets no button at all. A clean-up is
 * applied the moment it lands (see `recognizeSelection`), so undo puts the ink
 * back; an equation is shown as a preview first, because replacing someone's
 * strokes with a typeset line is worth one confirmation.
 *
 * `enabled` is the account gate the caller resolved; this component never
 * re-derives whether the assistant is available.
 */
export function SelectionActions({
  stage,
  boardId,
  enabled,
}: {
  stage: StageHandle | null;
  boardId: string;
  /** Same gate the dock uses: only offered when the account may use the assistant. */
  enabled: boolean;
}): JSX.Element | null {
  const [selection, setSelection] = useState<StageSelection | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<RecognitionDraft | null>(null);
  // The live selection, for the moment an answer lands: state is a render-time
  // snapshot, and an answer must not be shown over ink the person has changed.
  const selectionRef = useRef<StageSelection | null>(null);

  useEffect(() => {
    if (!enabled || !stage) return;

    // The stage calls this immediately with the current selection, then on
    // every change. A new selection is also the moment the last failure stops
    // being about what is on screen, and the moment an open preview stops
    // matching the ink it was read from — so it is discarded rather than
    // applied to strokes the person has since changed.
    return stage.subscribeSelection((next) => {
      selectionRef.current = next;
      setSelection(next);
      setError(null);
      setPreview(null);
    });
  }, [enabled, stage]);

  useEffect(() => {
    if (error === null) return;
    const timer = window.setTimeout(() => setError(null), ERROR_LINGER_MS);
    return () => window.clearTimeout(timer);
  }, [error]);

  // Escape is the board's own "put that away" key, so it closes a preview
  // without the person hunting for Cancel.
  useEffect(() => {
    if (preview === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreview(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [preview]);

  const runCleanup = useCallback(async () => {
    if (!stage || busy !== null) return;

    setBusy("cleanup");
    setError(null);
    try {
      const response = await recognizeSelection(stage, boardId);
      // A successful swap clears the selection, so this control removes itself.
      // `null` means the crop never left the tab: nothing readable to send.
      if (response === null) setError("That selection could not be read.");
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setBusy(null);
    }
  }, [stage, boardId, busy]);

  const runGraph = useCallback(async () => {
    if (!stage || busy !== null) return;

    setBusy("graph");
    setError(null);
    try {
      const draft = await requestRecognition(stage, boardId, "math");
      if (draft === null) {
        // The crop never left the tab: nothing readable to send.
        setError("That selection could not be read.");
      } else if (!sameInk(selectionRef.current, draft.selection)) {
        // The selection moved while the model was reading, so this answer is
        // about ink that is no longer under the person's hand.
        setError("The selection changed while reading. Try again.");
      } else {
        // The board is left alone until Apply: this answer is a proposal.
        setPreview(draft);
      }
    } catch (failure) {
      setError(failureMessage(failure));
    } finally {
      setBusy(null);
    }
  }, [stage, boardId, busy]);

  const applyPreview = useCallback(() => {
    if (!stage || preview === null) return;

    // The ids from request time, not whatever is selected now: the answer
    // describes exactly that ink.
    stage.replaceElements(
      preview.selection.elementIds,
      preview.response.elements,
      preview.response.files,
    );
    setPreview(null);
  }, [stage, preview]);

  if (!enabled || !stage || !selection || !selection.readable) return null;

  const inFlight = busy !== null;

  // Pictures are derived per render rather than stashed in state: `files` is the
  // source of truth, and Apply needs the whole response either way.
  const equationImage = preview
    ? findPreviewImage(
        preview.response.elements,
        preview.response.files,
        "equation",
        "Recognised equation",
      )
    : null;
  const plotImage = preview
    ? findPreviewImage(
        preview.response.elements,
        preview.response.files,
        "plot",
        "Plot of the recognised equation",
      )
    : null;

  const artifact = preview?.response.artifact;
  // A math request that came back as geometry is not what Graph promised, so it
  // is reported rather than offered as an edit.
  const notEquation = artifact !== undefined && artifact.kind !== "equation";
  // The equation can still be set without a curve; say so instead of leaving a
  // gap where a plot was expected.
  const cannotGraph =
    artifact?.kind === "equation" &&
    (!artifact.plot || plotImage === null);

  return (
    // The wrapper spans the canvas width so the pill can centre, but it is not a
    // hit target: only controls take the pointer, so the canvas underneath keeps
    // every gesture around them.
    //
    // Sits on the canvas's 12px inset like the footer islands, and below the
    // dock (which stands 4rem up). On a phone, and on short viewports, the dock
    // owns the strip above Excalidraw's toolbar and runs the canvas's width, so
    // the actions step above it instead of being painted over.
    <div className="pointer-events-none absolute inset-x-0 bottom-5 z-20 flex flex-col items-center gap-2 px-3 max-sm:bottom-[11rem] [@media(max-height:34rem)]:bottom-[11rem]">
      {/* Above the buttons, so a taller preview grows away from the canvas's
          bottom edge instead of over it. */}
      {preview ? (
        <section
          role="group"
          aria-label="Equation preview"
          className="pointer-events-none flex w-full max-w-[20rem] flex-col items-center gap-2 rounded-panel border border-line bg-glass px-3 py-2 shadow-floating backdrop-blur-md"
        >
          {equationImage ? (
            // MathJax renders the equation to an SVG data URL; next/image
            // cannot optimise a data URL, and this is not a network asset.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={equationImage.src}
              alt={equationImage.alt}
              width={equationImage.width}
              height={equationImage.height}
              className="h-auto max-h-24 w-auto max-w-full"
            />
          ) : null}

          {plotImage ? (
            // The plot is an SVG data URL rendered in this tab, not a network
            // asset; next/image has nothing to optimise here.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={plotImage.src}
              alt={plotImage.alt}
              width={plotImage.width}
              height={plotImage.height}
              className="h-auto max-h-24 w-auto max-w-full"
            />
          ) : null}

          {notEquation ? (
            <p className="text-center font-mono text-[10px] leading-4 text-secondary">
              That doesn&rsquo;t look like an equation.
            </p>
          ) : null}

          {cannotGraph ? (
            <p className="text-center font-mono text-[10px] leading-4 text-muted">
              The equation will be set, but it cannot be graphed yet.
            </p>
          ) : null}

          <div className="flex items-center gap-1.5">
            {/* A geometry answer has nothing to apply, so its Apply is absent
                rather than shown dead. */}
            {notEquation ? null : (
              <button
                type="button"
                onClick={applyPreview}
                disabled={inFlight}
                className={ACTION_BUTTON}
              >
                Apply
              </button>
            )}
            <button
              type="button"
              onClick={() => setPreview(null)}
              disabled={inFlight}
              className={ACTION_BUTTON}
            >
              Cancel
            </button>
          </div>
        </section>
      ) : null}

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => void runCleanup()}
          disabled={inFlight}
          aria-busy={busy === "cleanup"}
          className={ACTION_BUTTON}
        >
          {/* Both labels share one grid cell, so swapping them cannot change
              the control's width mid-run. */}
          <span className="inline-grid place-items-center whitespace-nowrap">
            <span aria-hidden="true" className="invisible col-start-1 row-start-1">
              Clean up
            </span>
            <span className="col-start-1 row-start-1">
              {busy === "cleanup" ? "Cleaning…" : "Clean up"}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => void runGraph()}
          disabled={inFlight}
          aria-busy={busy === "graph"}
          className={ACTION_BUTTON}
        >
          {/* The invisible label is the wider one ("Reading…"), so the button
              keeps one width from idle through the request. */}
          <span className="inline-grid place-items-center whitespace-nowrap">
            <span aria-hidden="true" className="invisible col-start-1 row-start-1">
              Reading…
            </span>
            <span className="col-start-1 row-start-1">
              {busy === "graph" ? "Reading…" : "Graph"}
            </span>
          </span>
        </button>
      </div>

      {/* Mounted while the control is (even empty), so a later failure is a
          change to a live region rather than a node inserted with its text. */}
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-none max-w-[18rem]"
      >
        {error ? (
          <p className="rounded-control border border-line bg-glass px-2.5 py-1 text-center font-mono text-[10px] leading-4 text-secondary shadow-floating backdrop-blur-md">
            {error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
