import { describe, expect, test } from "bun:test";
import { RecognitionError } from "../agent/recognize";
import { VisionError } from "../agent/vision";
import { failureFor } from "./recognize";

/**
 * The failure table, pinned without a database or a model.
 *
 * Every code the vision transport and the recognition validator can produce gets
 * its status and person-facing code here, plus the one case that matters most:
 * an ordinary `Error` is not a recognition failure and must be rethrown.
 */
describe("failureFor", () => {
  test.each([
    ["bad-image", 400, "bad-image"],
    ["unreadable", 422, "not-recognised"],
    ["unavailable", 502, "model-unavailable"],
  ] as const)("maps VisionError(%s) to %i %s", (code, status, expected) => {
    const failure = failureFor(new VisionError(code, "transport said no"));

    expect(failure?.status).toBe(status);
    expect(failure?.body.code).toBe(expected);
  });

  test.each([
    ["too-complex", 422, "too-complex"],
    ["unsupported-mode", 422, "unsupported-mode"],
    ["invalid-expression", 422, "invalid-expression"],
    ["unreadable", 422, "not-recognised"],
  ] as const)(
    "maps RecognitionError(%s) to %i %s",
    (code, status, expected) => {
      const failure = failureFor(new RecognitionError(code, "this is why"));

      expect(failure?.status).toBe(status);
      expect(failure?.body.code).toBe(expected);
    },
  );

  test("keeps the validator's own explanation for too-complex, unsupported-mode and invalid-expression", () => {
    expect(
      failureFor(new RecognitionError("too-complex", "over the limits"))?.body
        .error,
    ).toBe("over the limits");
    expect(
      failureFor(new RecognitionError("unsupported-mode", "shapes only"))?.body
        .error,
    ).toBe("shapes only");
    expect(
      failureFor(new RecognitionError("invalid-expression", "uses import"))?.body
        .error,
    ).toBe("uses import");
  });

  test("returns null for anything that is not a recognition failure", () => {
    expect(failureFor(new Error("boom"))).toBeNull();
    expect(failureFor("not even an error")).toBeNull();
  });
});
