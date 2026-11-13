/**
 * Probes label judgement against the live API.
 *
 *   bun run --cwd apps/server agent:probe
 *
 * Sends labels only — no images, no board content — and prints the individual
 * answers rather than an aggregate, so a wrong call is visible as a wrong call.
 * The cases below are representative, hard, and negative on purpose: a run that
 * only shows easy ones tells you nothing about the thresholds.
 */
import { env } from "../src/env.ts";
import { resolveFacets, type JudgeItem } from "../src/agent/judge.ts";

const CASES: JudgeItem[] = [
  // Settled in code: these should never reach the model.
  { id: "a", label: "typography" },
  { id: "b", label: "the grid I want" },
  { id: "c", label: "the onboarding flow" },

  // Free text that names no vocabulary word, so the model has to read it.
  { id: "d", label: "how the pricing table stacks on smaller devices" },
  { id: "e", label: "warm afternoon light through a window" },
  { id: "f", label: "handwritten notes pinned to a wall" },

  // Hard: a real judgement, where a wrong answer is plausible.
  { id: "g", label: "nobody has made this look good yet" },
  { id: "h", label: "the calm feeling before you start work" },

  // Negative: good labels that name no facet, and should stay unfiled.
  { id: "i", label: "too corporate" },
  { id: "j", label: "feels like a 70s catalogue" },
];

if (!env.typesafeEnabled) {
  console.error("TYPESAFE_API_KEY is not set; nothing was sent.");
  process.exit(1);
}

const started = performance.now();
const { decisions, model, usage } = await resolveFacets(CASES);
const elapsed = Math.round(performance.now() - started);

const rows = decisions.map((decision) => ({
  id: decision.id,
  source: decision.source,
  outcome: decision.outcome,
  option: decision.option ?? "—",
  p: decision.probability === null ? "—" : decision.probability.toFixed(2),
  fits: decision.fits === null ? "—" : decision.fits.toFixed(2),
  label: decision.label,
}));

console.log(`model ${model ?? "(none — every label resolved in code)"}`);
console.log(`endpoint ${env.typesafeSystemOneUrl}`);
console.log(
  `tokens in ${usage?.inputTokens ?? 0} / out ${usage?.outputTokens ?? 0} · ${elapsed} ms`,
);
console.table(rows);

const placed = decisions.filter((d) => d.outcome !== "unfiled").length;
const free = decisions.filter((d) => d.source === "label").length;
console.log(
  `${placed}/${decisions.length} placed · ${free} settled without a model call`,
);
