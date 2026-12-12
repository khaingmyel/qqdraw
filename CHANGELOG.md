# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
the project aims to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
It is pre-1.0, so the minor version may still carry breaking changes. The
complete history — every commit, not just the headline changes — is in
`git log`.

Entries under **[Unreleased]** are shipped from `main` and move under a version
heading when a release is tagged.

## [Unreleased]

### Added

- Coverage for the web app — its pure helpers, the collaboration hook, the socket
  client, and the components that mount without a browser — with a floor of its
  own in `apps/web/bunfig.toml`.
- A contents list, an inventory of what the editor gives you, and a FAQ covering
  the fork, Postgres, OAuth, model keys and hosting — the questions a first run
  raises.

### Changed

- CI runs each suite once, with coverage: `test:coverage` covers all three
  workspaces and enforces the floor in each `bunfig.toml`. The Bun install is
  cached between runs.

### Fixed

- Server tests no longer leak `mock.module` stubs into the files loaded after the
  recognition integration test, which failed the suite in CI depending on file
  order. Each test file now runs in its own module registry (`--isolate`).
- The fork is cloned from `khaingmyel/excalidraw-qqdraw`, its actual repository,
  in the README and in the deployment script's hint.

## [0.1.0] - 2026-12-12

### Added

- Continuous integration on every push and pull request: type-check, lint (web
  and API) and the test suites, with coverage floors per package.
- `SECURITY.md`, `CODE_OF_CONDUCT.md`, and issue and pull-request templates.
- A unit test for the canvas stage's pure scene helpers.

### Changed

- The canvas stage, and the sketch/run/scaffold agent modules, are split into
  focused files. No behaviour change; the public imports are unchanged.
- The API is now linted with `typescript-eslint`, and the dead code it surfaced
  is removed.

### Fixed

- The `@next/next/no-img-element` warnings are silenced, with reasons: those
  images are data-URL previews that `next/image` cannot optimise.
