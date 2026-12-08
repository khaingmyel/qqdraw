import type { RecognitionMode, RecognitionResponse } from "@qqdraw/shared";
import type {
  StageHandle,
  StageSelection,
} from "@/components/board/excalidraw-stage";
import { clientApi } from "@/lib/api";

/**
 * A recognition answer paired with the ink it was read from.
 *
 * The selection is captured at request time, not looked up later: by the time a
 * person decides what to do with the answer the board may have moved on, and the
 * ids to remove must be the ones the crop was taken from.
 */
export type RecognitionDraft = {
  response: RecognitionResponse;
  selection: StageSelection;
};

/**
 * Crops the selection and asks the server, without touching the scene.
 *
 * A clean-up can be applied the moment it lands, but an equation is worth a look
 * first, so the answer is returned as a draft and the caller decides whether it
 * becomes an edit. Returns null only when there is no crop to send; the caller
 * shows any failure, because the route's codes (`not-recognised`,
 * `too-complex`, `model-unavailable`, …) are what the person needs to hear —
 * swallowing them here would turn every failure into "that didn't work".
 */
export async function requestRecognition(
  stage: StageHandle,
  boardId: string,
  mode: RecognitionMode = "geometry",
): Promise<RecognitionDraft | null> {
  const crop = await stage.cropSelection();
  if (!crop) return null;

  const { image, selection } = crop;
  const response = await clientApi.recognize(boardId, {
    image,
    box: selection.bounds,
    mode,
    source: selection.elementIds,
  });

  return { response, selection };
}

/**
 * Crops the selection, asks the server, and swaps the strokes for the result.
 * Returns null when there is nothing readable; returns the response otherwise.
 *
 * The swap happens only after a successful answer: a failed recognition leaves
 * the board exactly as it was, so there is nothing half-drawn to delete. This is
 * the geometry path, where applying straight away is the whole point; see
 * `requestRecognition` for the draft an equation is previewed from.
 */
export async function recognizeSelection(
  stage: StageHandle,
  boardId: string,
  mode: RecognitionMode = "geometry",
): Promise<RecognitionResponse | null> {
  const draft = await requestRecognition(stage, boardId, mode);
  if (draft === null) return null;

  const { response, selection } = draft;
  stage.replaceElements(
    selection.elementIds,
    response.elements,
    response.files,
  );
  return response;
}
