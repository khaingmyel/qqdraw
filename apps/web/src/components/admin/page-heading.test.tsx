import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { PageHeading } from "./page-heading";

describe("PageHeading", () => {
  test("renders the title as the one heading and the description under it", () => {
    render(<PageHeading title="Boards" description="Every board you can see." />);

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Boards");
    expect(screen.getByText("Every board you can see.")).toBeTruthy();
  });

  test("an eyebrow is shown when given", () => {
    render(
      <PageHeading
        eyebrow="Overview"
        title="Boards"
        description="Every board you can see."
      />,
    );

    expect(screen.getByText("Overview").tagName).toBe("P");
  });

  test("no eyebrow means no empty paragraph", () => {
    const { container } = render(
      <PageHeading title="Boards" description="Every board you can see." />,
    );

    expect(container.querySelectorAll("p")).toHaveLength(1);
  });
});
