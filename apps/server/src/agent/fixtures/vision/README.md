# Vision fixtures

One JSON file per crop answer the parser is held to.

The tests never call the network: a test loads a file here, hands `response` to
`parseCropReading`, and compares the result with `expect`. So a fixture is
evidence about a contract — the parser — not a snapshot of a good afternoon.

## Format

| Field        | Meaning                                                                    |
| ------------ | -------------------------------------------------------------------------- |
| `name`       | the file name without `.json`                                              |
| `prompt`     | the prompt that was sent (`CLASSIFY_PROMPT`); empty when nothing was sent  |
| `model`      | the model that answered, or `hand-written`                                 |
| `recordedAt` | ISO timestamp of the request, or `null`                                    |
| `response`   | the model's raw answer, as the test feeds it to the parser                 |
| `expect`     | `{ "kind", "confidence" }` to expect, or `null` if the parser must throw   |
| `note`       | why this vector exists                                                     |

`expect: null` is the negative case: prose, an unknown kind, or a reading
outside the vocabulary must be refused, never coerced into `none`.

## Recording a real one

```sh
bun run --cwd apps/server vision:probe ./crop.png --record triangle
```

writes `triangle.json` in this directory with the prompt, model, timestamp,
raw response and the reading the model reported. An existing file is kept
unless `--force` is passed: a fixture that disagreed with the parser is worth
more than a fresh one.

## These files are hand-written

No key was available when Phase 1 landed, so every checked-in fixture has
`"model": "hand-written"` and `"recordedAt": null`. The `response` strings are
plausible answers written to pin the parser; they are not model output and say
nothing about how often the model is right. Replace them with real recordings
when a key is available.
