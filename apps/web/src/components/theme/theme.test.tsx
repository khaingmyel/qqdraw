import { beforeEach, describe, expect, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { ThemeProvider, useTheme } from "./theme-provider";
import { ThemeToggle } from "./theme-toggle";

/**
 * The provider's source of truth is `data-theme` on <html>, which the boot
 * script sets before paint. A test sets it the same way the script would, then
 * renders — no hydration step is involved.
 */
function withTheme(children: React.ReactNode) {
  return render(<ThemeProvider>{children}</ThemeProvider>);
}

function Probe() {
  const { mode } = useTheme();
  return <span data-testid="mode">{mode}</span>;
}

beforeEach(() => {
  document.documentElement.removeAttribute("data-theme");
  window.localStorage.clear();
});

describe("ThemeProvider", () => {
  test("useTheme outside the provider is a programming error, and says so", () => {
    expect(() => render(<Probe />)).toThrow(
      "useTheme must be used inside ThemeProvider",
    );
  });

  test("defaults to light when the document says nothing", () => {
    withTheme(<Probe />);
    expect(screen.getByTestId("mode").textContent).toBe("light");
  });

  test("reads the mode the document already carries", () => {
    document.documentElement.dataset.theme = "dark";
    withTheme(<Probe />);
    expect(screen.getByTestId("mode").textContent).toBe("dark");
  });
});

describe("ThemeToggle", () => {
  test("labels itself by the mode it will switch to", () => {
    withTheme(<ThemeToggle />);
    expect(
      screen.getByRole("button").getAttribute("aria-label"),
    ).toBe("Switch to dark appearance");
  });

  test("clicking darkens the document, persists it, and relabels", () => {
    withTheme(
      <>
        <ThemeToggle />
        <Probe />
      </>,
    );

    fireEvent.click(screen.getByRole("button"));

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("qqdraw-theme")).toBe("dark");
    expect(screen.getByTestId("mode").textContent).toBe("dark");
    expect(
      screen.getByRole("button").getAttribute("aria-label"),
    ).toBe("Switch to light appearance");
  });

  test("clicking again returns to light", () => {
    withTheme(<ThemeToggle />);

    const button = screen.getByRole("button");
    fireEvent.click(button);
    fireEvent.click(button);

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(window.localStorage.getItem("qqdraw-theme")).toBe("light");
  });
});
