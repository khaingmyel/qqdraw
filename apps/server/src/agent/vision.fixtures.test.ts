import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCropReading, VisionError, type CropKind } from "./vision";

const DIRECTORY = join(import.meta.dir, "fixtures", "vision");
const KINDS: CropKind[] = ["geometry", "equation", "none"];

/** Only the fields the replay reads; the rest of the shape is checked as it is loaded. */
type Fixture = {
  name: string;
  response: string;
  expect: { kind: CropKind; confidence: number } | null;
};

/** A half-written vector would pass silently, so every field is checked before use. */
function load(file: string): Fixture {
  const raw: unknown = JSON.parse(readFileSync(join(DIRECTORY, file), "utf8"));
  if (typeof raw !== "object" || raw === null) throw new Error(`${file}: not an object`);
  const data = raw as Record<string, unknown>;
  const text = (key: string): string => {
    const value = data[key];
    if (typeof value !== "string") throw new Error(`${file}: ${key} is not a string`);
    return value;
  };

  const name = text("name");
  if (name !== file.replace(/\.json$/, "")) throw new Error(`${file}: name does not match its file`);
  text("prompt");
  text("model");
  if (text("note").trim() === "") throw new Error(`${file}: note is empty`);
  if (data.recordedAt !== null && typeof data.recordedAt !== "string") {
    throw new Error(`${file}: recordedAt is neither a string nor null`);
  }

  let expect: Fixture["expect"] = null;
  if (data.expect !== null) {
    const answer = data.expect;
    if (typeof answer !== "object" || answer === null) throw new Error(`${file}: expect is neither an object nor null`);
    const { kind, confidence } = answer as Record<string, unknown>;
    if (!KINDS.includes(kind as CropKind)) throw new Error(`${file}: expect.kind is not a kind`);
    if (typeof confidence !== "number") throw new Error(`${file}: expect.confidence is not a number`);
    expect = { kind: kind as CropKind, confidence };
  }

  return { name, response: text("response"), expect };
}

const fixtures = readdirSync(DIRECTORY)
  .filter((file) => file.endsWith(".json"))
  .sort()
  .map(load);

describe("vision fixtures", () => {
  // An emptied or renamed directory would otherwise leave the loop with nothing to run.
  test("holds at least four vectors", () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(4);
  });

  for (const fixture of fixtures) {
    test(fixture.name, () => {
      if (fixture.expect === null) {
        let thrown: unknown;
        try {
          parseCropReading(fixture.response);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(VisionError);
        expect((thrown as VisionError).code).toBe("unreadable");
        return;
      }

      const reading = parseCropReading(fixture.response);
      expect(reading.kind).toBe(fixture.expect.kind);
      expect(Math.abs(reading.confidence - fixture.expect.confidence)).toBeLessThanOrEqual(1e-9);
    });
  }
});
