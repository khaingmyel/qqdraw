/**
 * Test-environment teardown.
 *
 * Runs after the DOM preload (`happy-dom.ts`), so `@testing-library/react` is
 * first imported with a document already in place. Unmounting every rendered
 * tree keeps one test's components out of the next one's DOM.
 */
import { afterEach } from "bun:test";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
});
