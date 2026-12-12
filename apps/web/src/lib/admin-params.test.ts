import { describe, expect, test } from "bun:test";
import { positiveInt, single } from "./admin-params";

describe("single", () => {
  test("a plain string passes through", () => {
    expect(single("design")).toBe("design");
  });

  test("a repeated param is ambiguous, so it reads as empty", () => {
    expect(single(["a", "b"])).toBe("");
  });

  test("a missing param is empty", () => {
    expect(single(undefined)).toBe("");
  });
});

describe("positiveInt", () => {
  test("a positive integer is that number", () => {
    expect(positiveInt("3")).toBe(3);
  });

  test("leading zeros still parse as an integer", () => {
    expect(positiveInt("007")).toBe(7);
  });

  test("empty, zero, negative, fractional and non-numeric are 'first page'", () => {
    expect(positiveInt("")).toBeUndefined();
    expect(positiveInt("0")).toBeUndefined();
    expect(positiveInt("-2")).toBeUndefined();
    expect(positiveInt("1.5")).toBeUndefined();
    expect(positiveInt("abc")).toBeUndefined();
  });
});
