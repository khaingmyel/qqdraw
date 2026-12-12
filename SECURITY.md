# Security policy

## Reporting a vulnerability

Please do **not** open a public issue for a security problem.

Report it privately through GitHub's [private vulnerability reporting](https://github.com/khaingmyel/qqdraw/security/advisories/new),
or email **khaingmyel.dev@gmail.com** if you would rather not use GitHub.

Include what you can — the commit or version, a description of the issue, and a
minimal reproduction. You will get an acknowledgement, an honest assessment of
whether it is exploitable, and credit in the fix if you would like it.

## Supported versions

qqdraw is pre-1.0 and ships from `main`. Security fixes land there; there is no
back-port branch yet. Pin a commit or an image tag if you run it in production.

## Scope

In scope: authentication and sessions, the realtime socket, the agent's request
path, file upload and storage, and any way a board can be read or written by
someone who should not see it.

[docs/security.md](docs/security.md) is the running record of the review — what
each known risk was, how the code handles it now, and what is deliberately left
alone.

Out of scope: anything that requires an already-compromised browser or machine,
and issues in dependencies that the application cannot reach from input.
