/**
 * What kind of drawing a request needs, judged before the planner answers.
 *
 * The dialect router chooses *which diagram*; this chooses which *vocabulary*.
 * A cloud architecture is a flowchart by dialect and still needs its own rules —
 * boundaries, what belongs inside them, which shapes say "this holds data" —
 * that would be noise in every other request. So the domain is judged separately
 * and code injects the section that matches it.
 *
 * Jev judges; code decides. The model is asked what the request describes, never
 * what to draw about it. The judgement itself is made once, with the tool and the
 * strategy, in `brief.ts`; what lives here is the vocabulary that answer is
 * turned into.
 */

/**
 * The domains a section exists for.
 *
 * One entry today. This is a list rather than a boolean because the next domain
 * is a judgement plus a paragraph of guidance — a data platform, a hardware
 * rack, a business process — and adding one should not change the router's
 * shape.
 */
export type DrawingDomain = "cloud";

/** Where a Noul stops saying "this is deployed infrastructure". */
export const CLOUD_PROBABILITY = 0.7;

/**
 * Requests that name the domain outright, settled in code without a judgement.
 *
 * Deliberately product names and infrastructure nouns rather than words with a
 * second life: "lambda" is a calculus as often as a function, and "region" is
 * anywhere, so neither is here. A request this pattern misses is still judged by
 * the model, which is what the call is for.
 */
const NAMED =
  /\b(?:aws|amazon web services|azure|gcp|google cloud|cloud architecture|cloud infrastructure|vpc|subnet|kubernetes|k8s|eks|ecs|gke|aks|s3|rds|dynamodb|cloudfront|load balancer|api gateway|availability zone|autoscaling|terraform|cloudformation|infrastructure as code|deployment topology|network diagram)\b/i;

/** The domain a request names, or null when it names none. */
export function namedDomain(prompt: string): DrawingDomain | null {
  return NAMED.test(prompt) ? "cloud" : null;
}

/**
 * What the planner is told about a cloud architecture, in addition to its usual
 * prompt.
 *
 * Written as rules about a picture rather than as a product tour: the point is
 * that a reader can tell what is inside the network, what crosses the boundary,
 * and which boxes hold data — not that the right logos appear. Every rule here is
 * one the builder can actually draw, because advice the renderer cannot honour is
 * worse than none.
 */
const CLOUD_GUIDANCE = `## This request is about deployed infrastructure

Draw where things run, not only what they are.

- A boundary is a "subgraph". Put everything that runs inside it between the "subgraph" line and its "end":
    subgraph vpc[VPC 10.0.0.0/16]
      api[Orders API]
    end
  Use the words the person used for the boundary — region, availability zone, VPC, subnet, cluster, namespace, account. Do not invent a CIDR, a region code or an account id; if they gave none, name the boundary without one.
- Group by where a thing runs, not by what it is. A subnet holds the services in it; it is not "the databases". Two services in different subnets are in two boundaries, and the same service does not appear in both. Three levels is enough — region, then zone, then subnet — and nesting deeper than that is a diagram nobody can read.
- Nothing has to be grouped: a person, a client, the internet and a third-party API usually sit outside every boundary, and that is what makes the boundary mean something.
- Edges cross boundaries freely, and that is the point of drawing them: show the flow that leaves one subnet and arrives in another.
- Label an arrow that crosses a boundary with what it carries — "HTTPS", "gRPC", "SQL", "events" — because the crossing is what a reader is looking for.
- Say what each thing is with the shape that already means it: a box for a service or compute, a cylinder "A[(...)]" for anything that holds or buffers data — a database, a bucket, a queue, a cache, a volume — a diamond for a gateway, a load balancer or an authorisation check, a circle for a person or an external client, "A>words]" for a note. The product name goes in the label, so a cylinder reading "orders (Postgres)" is right where a logo would be decoration.
- Name the services the request actually needs. Six to twelve reads as an architecture; thirty reads as a map of a provider's catalogue. Draw the ones a person describing this system would name out loud.
- No legend, no title block, no invented iconography and no decorative colour. The heading the builder draws is the title.

If this request is not really about deployment — a program's internal parts, a process people follow, a data model — ignore all of the above and answer as you usually would.`;

export function domainGuidance(domain: DrawingDomain): string {
  return domain === "cloud" ? CLOUD_GUIDANCE : "";
}
