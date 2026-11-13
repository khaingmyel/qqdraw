import { noul } from "@typesafe-ai/sdk";
import { env } from "../env.ts";
import { fetchSystemOne, type SystemOneTransport } from "./system-one.ts";

/**
 * What kind of drawing a request needs, judged before the planner answers.
 *
 * The dialect router chooses *which diagram*, and it is enough for a request
 * about a process, a schema or a lifecycle. It is not enough for a cloud
 * architecture: a network diagram is a flowchart by dialect and needs a
 * vocabulary of its own — boundaries, what belongs inside them, which shapes say
 * "this holds data" — that would be noise in every other request. So the domain
 * is judged separately and code injects the section that matches it.
 *
 * Jev judges; code decides. The model is asked what the request describes, never
 * what to draw about it, and the table below turns that answer into text the
 * planner reads. An unknown or doubtful answer yields nothing at all: a wrong
 * section bends every region of the answer at once, the same tradeoff as a wrong
 * dialect hint, and silence is the better mistake.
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
 * Requests that name the domain outright, settled in code without a call.
 *
 * Deliberately product names and infrastructure nouns rather than words with a
 * second life: "lambda" is a calculus as often as a function, and "region" is
 * anywhere, so neither is here. A request this pattern misses is still judged by
 * the model, which is what the call is for.
 */
const NAMED =
  /\b(?:aws|amazon web services|azure|gcp|google cloud|cloud architecture|cloud infrastructure|vpc|subnet|kubernetes|k8s|eks|ecs|gke|aks|s3|rds|dynamodb|cloudfront|load balancer|api gateway|availability zone|autoscaling|terraform|cloudformation|infrastructure as code|deployment topology|network diagram)\b/i;

export type DomainHint = {
  domain: DrawingDomain;
  /** The probability the answer is right: 1 when the request named it. */
  probability: number;
  /** Traced because a wrong section is a bug in code or in the model, not both. */
  source: "named" | "model";
};

export type DomainDeps = { transport?: SystemOneTransport };

/**
 * The domain a request needs a section for, or null for none.
 *
 * Never throws for a doubtful answer. Whether the *endpoint* is reachable is the
 * caller's problem — it catches and carries on without a section, because a
 * judge that is down must not stop a drawing the planner can make alone.
 */
export async function decideDomain(
  prompt: string,
  signal?: AbortSignal,
  deps: DomainDeps = {},
): Promise<DomainHint | null> {
  if (NAMED.test(prompt)) {
    return { domain: "cloud", probability: 1, source: "named" };
  }
  if (signal?.aborted) return null;

  const transport = deps.transport ?? fetchSystemOne;
  const result = await transport.systemOne({
    model: env.typesafeModel,
    state: { request: prompt },
    questions: {
      // A Noul rather than a Choice: "not this domain" is an answer, and a Choice
      // would have to pick a domain anyway and let code guess at the confidence.
      cloud: noul(
        "Does `request` describe deployed infrastructure — what runs where, and inside which network, cluster or account — rather than the parts inside one program, a process people follow, or the data a system keeps?",
      ),
    },
  });

  const answer = result.answers.cloud;
  if (answer?.type !== "noul") {
    throw new Error("The model did not answer the domain question.");
  }
  if (answer.noul < CLOUD_PROBABILITY) return null;

  return { domain: "cloud", probability: answer.noul, source: "model" };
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
