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

<!-- When you cut the first tagged release, replace the line above with
     `## [0.1.0] - YYYY-MM-DD` and start a fresh `## [Unreleased]`. -->
