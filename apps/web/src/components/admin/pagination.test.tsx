import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { Pagination } from "./pagination";

describe("Pagination", () => {
  test("shows the visible range, the page count, and both links", () => {
    render(
      <Pagination
        basePath="/admin/accounts"
        params={{ q: "a" }}
        page={2}
        pageSize={10}
        total={35}
      />,
    );

    expect(screen.getByText("11–20 of 35")).toBeTruthy();
    expect(screen.getByText("Page 2 / 4")).toBeTruthy();

    const previous = screen.getByRole("link", { name: "Previous" });
    const next = screen.getByRole("link", { name: "Next" });
    expect(previous.getAttribute("href")).toBe("/admin/accounts?q=a");
    expect(next.getAttribute("href")).toBe("/admin/accounts?q=a&page=3");
  });

  test("an empty list says so and neither end is a link", () => {
    render(
      <Pagination
        basePath="/admin/boards"
        params={{}}
        page={1}
        pageSize={10}
        total={0}
      />,
    );

    expect(screen.getByText("Nothing to show")).toBeTruthy();
    expect(screen.getByText("Page 1 / 1")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Previous" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
    expect(
      screen.getByText("Previous").getAttribute("aria-disabled"),
    ).toBe("true");
  });

  test("on the last page only Previous is a link", () => {
    render(
      <Pagination
        basePath="/admin/boards"
        params={{}}
        page={3}
        pageSize={10}
        total={25}
      />,
    );

    expect(screen.getByRole("link", { name: "Previous" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
  });
});
