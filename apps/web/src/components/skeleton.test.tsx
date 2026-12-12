import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { Skeleton } from "./skeleton";

describe("Skeleton", () => {
  test("is hidden from assistive tech and carries the call-site geometry", () => {
    const { container } = render(
      <Skeleton className="h-4 w-10" style={{ width: 40, height: 16 }} />,
    );

    const bone = container.firstElementChild as HTMLElement;
    expect(bone.getAttribute("aria-hidden")).toBe("true");
    expect(bone.className).toContain("h-4");
    expect(bone.className).toContain("w-10");
    expect(bone.style.width).toBe("40px");
    expect(bone.style.height).toBe("16px");
  });

  test("renders with no props at all", () => {
    const { container } = render(<Skeleton />);
    expect(container.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });
});
