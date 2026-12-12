# Contributing

qqdraw is a small stack on purpose — one Bun monorepo, one Postgres, one canvas
fork. A change is welcome if it keeps it that way. This page is the short version
of how the pieces fit and what a good patch looks like; the reasoning lives in
[`docs/`](docs/) and the README.

## Before you write code

Open an issue for anything larger than a fix: a new surface, a protocol change, a
schema change, or anything inside the canvas fork. The design notes record
decisions that are easy to undo by accident, and a pull request that has to
relitigate one costs more than the issue would have.

The _Not included (deliberately)_ section of the [README](README.md#not-included-deliberately)
lists the things that are missing because they were left out, not because nobody
got to them. Check it before proposing one of them.

## Getting a stack

The [Quickstart](README.md#quickstart) is the canonical setup. Two things in it
are worth knowing before they surprise you:

- **The canvas is a separate repository.** `vendor/excalidraw` is a clone with
  its own yarn lockfile and its own history; it is gitignored here and consumed
  as the generated `packages/canvas`. Read [docs/fork.md](docs/fork.md) before
  touching it, and never edit `packages/canvas` — it is overwritten by
  `bun run canvas:build`.
- **Signing in is local.** `.env.example` sets `AUTH_DEV_BYPASS=1`, so the
  development form takes any address and `POST /api/auth/dev` mints a session.
  That switch must be off in production; it is never enabled automatically.

`bun run db:up` publishes Postgres on `127.0.0.1:5432`, so it fails if something
else already holds that port. Point `DATABASE_URL` at any Postgres 14+ instance
instead.

## Where a change belongs

| Change                                      | Lives in                                               |
| ------------------------------------------- | ------------------------------------------------------ |
| a wire message, its validation, merge rules | `packages/shared`                                      |
| an HTTP route, a query, the room, the agent | `apps/server/src`                                      |
| a page, a component, a client hook          | `apps/web/src`                                         |
| canvas internals (rendering, tools, export) | `vendor/excalidraw` — see [docs/fork.md](docs/fork.md) |
| the built canvas artifact                   | `packages/canvas` — generated, never edited            |

`packages/shared` is the contract between the two apps. Changing a message means
changing both sides and the tests that pin it, in one commit; the two apps must
never disagree about the wire.

## The checks

CI runs two jobs ([`ci.yml`](.github/workflows/ci.yml) and
[`secrets.yml`](.github/workflows/secrets.yml)): the first type-checks, lints
and tests on every push and pull request, the second scans every commit for a
credential. Run the same commands locally before you open the pull request:

| Command                  | What it proves                                                     |
| ------------------------ | ------------------------------------------------------------------ |
| `bun run typecheck`      | every workspace compiles                                           |
| `bun run test`           | merge rules and protocol validation                                |
| `bun run test:coverage`  | the same suites, against the coverage floors in each `bunfig.toml` |
| `bun run lint`           | ESLint over the web app and the API                                |
| `bun run smoke`          | REST and the whole WebSocket protocol, end to end                  |
| `bun run admin:smoke`    | the platform-administration routes                                 |
| `bun run presence:check` | real browser: two tabs, cursors, minimap, library                  |
| `bun run landing:check`  | real browser: landing layout, Lenis, both scroll scenes            |
| `bun run secrets:check`  | no credential in any commit                                        |

CI type-checks the web app only where the Excalidraw fork's build is present
(see [docs/fork.md](docs/fork.md)); on a fresh checkout `bun run typecheck`
still covers every workspace once you have run `canvas:build`.

The browser checks reuse a running `bun run dev` if there is one, and need a
Playwright Chromium in the cache (`bunx playwright install chromium`). They are
the only way to see the things that break silently — a cursor that stops
painting, a scene that never flips `--p` — so run the one next to your change
even though it takes a minute.

## Commits and pull requests

Subjects follow the history: a type, a colon, a lowercase sentence, no scope, no
full stop.

```
feat: let a board keep a conversation, and read back days
fix: draw a polygon as a line, not a hand-drawn stroke
docs: record the secret scan
```

The types in use are `feat`, `fix`, `docs`, `refactor`, `chore` and `security`.
One idea per commit: tests travel with the change they cover, and documentation
gets its own commit rather than riding along. Say _why_ in the body when the diff
alone does not.

In the pull request, describe what changed and what you ran. A short recording or
screenshot is worth more than a paragraph for anything visual.

## Style

- Comments explain **why**, not what. If the code needs a comment to say what it
  does, the name is usually the problem.
- British spellings — _normalise_, _centre_, _licence_.
- Keep the documentation current: a behaviour change means the README or the
  matching file in `docs/` changes in the same pull request.
- Nothing in the product is decorative by accident. The interface follows one
  achromatic system ([docs/design-system.md](docs/design-system.md)); a new
  colour or a new corner radius is a decision, not a detail.

## Security

- Never commit a credential. Install the hook once per clone with
  `bun run hooks:install`; it refuses a commit that carries one, and every push
  is scanned in CI regardless.
- If a key was ever pushed, **rotate it first**. Removing it from a later commit
  does not unpublish it.
- Report a vulnerability through the repository's private security advisory
  rather than a public issue — [SECURITY.md](SECURITY.md) says how.
  [docs/security.md](docs/security.md) is the record of the review so far.

## Code of conduct

Be decent to each other. The project follows
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md); report a problem to the maintainer at
khaingmyel.dev@gmail.com.

## Licence

qqdraw is MIT ([LICENSE](LICENSE)). Contributions are accepted under the same
licence; there is no CLA to sign.
