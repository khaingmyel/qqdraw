/**
 * DOM preload, and the only thing that must run before Testing Library is
 * imported.
 *
 * `@testing-library/dom` binds `screen` to `document.body` when the module is
 * first evaluated, so `document` has to exist by then. Keeping registration in
 * its own preload (listed first in `bunfig.toml`) guarantees that order;
 * importing Testing Library from the same module would evaluate it too early.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register();

// Makes React 19 treat Testing Library's render/fireEvent as act-aware, so state
// updates flush synchronously and the "not wrapped in act" warning never fires.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;
