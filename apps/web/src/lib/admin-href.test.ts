import { describe, expect, test } from "bun:test";
import { adminListHref } from "./admin-href";

describe("adminListHref", () => {
  test("no filters and the first page is the bare path", () => {
    expect(adminListHref("/admin/accounts", {})).toBe("/admin/accounts");
  });

  test("only the filters that have a value are written", () => {
    const href = adminListHref("/admin/boards", {
      q: "design",
      visibility: undefined,
      owner: "",
    });
    expect(href).toBe("/admin/boards?q=design");
  });

  test("page one is omitted; a later page is added", () => {
    expect(adminListHref("/admin/accounts", { q: "a" }, 1)).toBe(
      "/admin/accounts?q=a",
    );
    expect(adminListHref("/admin/accounts", { q: "a" }, 3)).toBe(
      "/admin/accounts?q=a&page=3",
    );
  });

  test("values are URL-encoded", () => {
    expect(adminListHref("/admin/accounts", { q: "a b&c" })).toBe(
      "/admin/accounts?q=a+b%26c",
    );
  });
});
