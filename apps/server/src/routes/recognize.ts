import { Elysia, t } from "elysia";
import {
  MAX_RECOGNITION_BODY_BYTES,
  MAX_RECOGNITION_SOURCE_ELEMENTS,
  RECOGNITION_MODES,
  type RecognitionMode,
  type RecognitionRequest,
  type RecognitionResponse,
} from "@qqdraw/shared";
import { askBudget, type AskVerdict } from "../agent/budget.ts";
import { RecognitionError, recognizeCrop } from "../agent/recognize.ts";
import { VisionError, visionFromEnv } from "../agent/vision.ts";
import { sessionUser } from "../auth/session.ts";
import { boardForViewer } from "../boards/service.ts";
import {
  aiCapabilityFor,
  askLimitFor,
  getPlatformSettings,
} from "../platform/settings.ts";

/**
 * Recognising a sketch, over HTTP rather than `/ws`.
 *
 * A recognition is one person's edit that produces elements: it needs no room, no
 * turn record and no agent slot, and the elements then travel on the ordinary
 * change wire (docs/blackboard.md §3). Keeping it off the socket also means a
 * two-second model call never holds the room's single agent turn.
 *
 * The gates are the ones `ask` already applies — sign-in, the platform switch,
 * the account allow-list and the shared hourly budget — so recognition cannot
 * become a second policy with a second way to overspend.
 */

/** The shape every failure leaves with: a sentence for the person and a code. */
type Failure = {
  status: 400 | 422 | 502;
  body: { error: string; code: string };
};

const NOT_RECOGNISED = {
  status: 422,
  body: {
    error: "No shape was recognised in that sketch",
    code: "not-recognised",
  },
} as const;

/**
 * The transport's failures, in the person-facing vocabulary of §3.3.
 *
 * `null` means "not a recognition failure": the caller rethrows it so Elysia logs
 * a real bug instead of the route reporting a 4xx for it. Pure and exported so a
 * test can pin the table without a database or a model.
 */
export function failureFor(error: unknown): Failure | null {
  if (error instanceof VisionError) {
    switch (error.code) {
      case "bad-image":
        return {
          status: 400,
          body: {
            error: "That selection could not be read as an image",
            code: "bad-image",
          },
        };
      case "unreadable":
        return NOT_RECOGNISED;
      case "unavailable":
        // The model was asked and did not answer: not the person's mistake, and
        // worth retrying, so it is a 502 rather than a 4xx.
        return {
          status: 502,
          body: {
            error: "The assistant could not be reached",
            code: "model-unavailable",
          },
        };
    }
  }

  if (error instanceof RecognitionError) {
    switch (error.code) {
      case "unreadable":
        return NOT_RECOGNISED;
      case "too-complex":
      case "unsupported-mode":
      case "invalid-expression":
        // These carry their own explanation ("a spec over the limits", "this
        // build does not draw that", "the expression uses import, which this
        // build does not plot"), which is what the person needs to hear.
        return {
          status: 422,
          body: { error: error.message, code: error.code },
        };
    }
  }

  return null;
}

/** The modes this route accepts, typed by the shared contract rather than a copy. */
const MODES: readonly RecognitionMode[] = RECOGNITION_MODES;

const modeSchema = t.Union(MODES.map((value) => t.Literal(value)));

export const recognitionRoutes = new Elysia({ prefix: "/api", tags: ["boards"] })
  .post(
    "/boards/:id/recognize",
    async ({ request, params, body, status }) => {
      // A model call costs money and takes seconds, so it belongs to someone
      // accountable rather than to whoever holds the board's link.
      const user = await sessionUser(request);
      if (!user) {
        return status(401, {
          error: "Sign in to recognise a sketch",
          code: "sign-in-required",
        });
      }

      // The authority `GET /api/boards/:id` uses, and the same message, so a
      // private board cannot be discovered through this endpoint.
      const board = await boardForViewer(params.id, user.id);
      if (!board) {
        return status(404, { error: "Board not found" });
      }

      // The platform switch and the allow-list. Read once: the capability and the
      // hourly limit both come from the same row, and a refusal here costs no
      // budget because nothing was sent to a model.
      const settings = await getPlatformSettings();
      const capability = await aiCapabilityFor(user.id, settings);
      if (!capability.enabled) {
        return status(403, {
          error: "The assistant is turned off on this platform",
          code: "ai-disabled",
        });
      }
      if (!capability.allowed) {
        return status(403, {
          error: "The assistant is not enabled for this account",
          code: "ai-not-allowed",
        });
      }

      // The budget is shared with `ask`, and it is checked *before* the crop is
      // sent: a refused request must not reach the model. An allow-listed account
      // is exempt, exactly as it is for a turn.
      const verdict: AskVerdict = capability.unlimitedTurns
        ? { allowed: true }
        : askBudget.take(user.id, askLimitFor(settings));
      if (!verdict.allowed) {
        const minutes = Math.max(1, Math.ceil(verdict.retryAfterMs / 60_000));
        return status(429, {
          error: `That is ${verdict.limit} sketches this hour — try again in ${minutes} minute${minutes === 1 ? "" : "s"}`,
          code: "agent-rate-limited",
        });
      }

      // The platform says yes but the deployment has no key: an honest "not
      // configured" rather than a switch that promises vision it cannot reach.
      const vision = visionFromEnv();
      if (!vision) {
        return status(503, {
          error: "The assistant is not configured",
          code: "model-unavailable",
        });
      }

      // Typed as the shared request so a field added on one side and forgotten on
      // the other is a compile error rather than a silently ignored property.
      const input: RecognitionRequest = body;

      try {
        const outcome = await recognizeCrop({
          vision,
          image: input.image,
          box: input.box,
          mode: input.mode,
          requestId: crypto.randomUUID(),
        });

        if (outcome.kind === "none") {
          // Math mode was asked for an equation, so "no shape" would be the wrong
          // words; the code is shared because the person's next step is the same.
          return status(422, {
            error:
              input.mode === "math"
                ? "No equation was recognised in that sketch"
                : NOT_RECOGNISED.body.error,
            code: NOT_RECOGNISED.body.code,
          });
        }

        const response: RecognitionResponse = {
          artifact: outcome.artifact,
          elements: outcome.elements,
          files: outcome.files,
        };
        return status(200, response);
      } catch (error) {
        const failure = failureFor(error);
        if (failure) return status(failure.status, failure.body);

        // A bug, not a decline: let Elysia's handler log it.
        throw error;
      }
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        // The cap covers the whole body, and base64 grows a 4 MB crop by a
        // third, so this is the largest string that still fits the image limit.
        image: t.String({ maxLength: MAX_RECOGNITION_BODY_BYTES }),
        // The selection's bounds, so normalised vertices land back on the ink.
        box: t.Object({
          x: t.Number(),
          y: t.Number(),
          width: t.Number({ exclusiveMinimum: 0 }),
          height: t.Number({ exclusiveMinimum: 0 }),
        }),
        mode: modeSchema,
        // Ids of the strokes the crop came from. The client tombstones these;
        // the server only refuses an absurd selection.
        source: t.Array(t.String({ maxLength: 128 }), {
          maxItems: MAX_RECOGNITION_SOURCE_ELEMENTS,
        }),
      }),
      detail: {
        summary: "Recognise a hand-drawn sketch and return elements to draw",
      },
    },
  );
