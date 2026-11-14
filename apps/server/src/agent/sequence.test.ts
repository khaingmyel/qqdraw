import { describe, expect, test } from "bun:test";
import { buildSequence, frameIndexFor, type BuildOptions } from "./build";
import {
  HEADER_HEIGHT,
} from "./layout";
import {
  MAX_SEQUENCE_TEXT,
  compileSequence,
  layoutSequence,
  looksLikeSequence,
  type SequenceItem,
  type SequenceMessage,
  type SequencePlan,
} from "./sequence";

/**
 * The acceptance case: the request a person actually wrote, drawn as they
 * wrote it. If only one test in this file passes, it should be this one.
 */
const ACCEPTANCE = `sequenceDiagram
    autonumber
    actor User
    participant Edge as Edge Proxy
    participant Auth as Auth Service
    participant DB as Vector Store

    User->>+Edge: POST /v1/query (Bearer Token)
    Edge->>+Auth: Validate JWT

    alt Token Valid
        Auth-->>-Edge: 200 OK (Claims)
        Edge->>+DB: Similarity Search (k=5)
        loop Retry on Timeout (Max 3)
            DB->>DB: HNSW Index Scan
        end
        DB-->>-Edge: Top-K Embeddings
        Edge-->>User: 200 JSON Payload
    else Token Expired
        Auth-->>Edge: 401 Unauthorized
        Edge-->>-User: 401 Error
    end`;

function compile(source: string, title = "Query path"): SequencePlan {
  const parsed = compileSequence(source, { title });
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.plan;
}

function messagesIn(items: readonly SequenceItem[]): SequenceMessage[] {
  const out: SequenceMessage[] = [];
  const walk = (list: readonly SequenceItem[]): void => {
    for (const item of list) {
      if (item.kind === "message") out.push(item);
      else if (item.kind === "fragment") {
        for (const section of item.sections) walk(section.items);
      }
    }
  };
  walk(items);
  return out;
}

const OPTIONS: BuildOptions = {
  requestId: "req-1",
  workerId: "flow",
  by: "user-alice",
  originX: 100,
  originY: 50,
  now: 1_700_000_000_000,
};

const PREFIX = "req-1-flow";

function build(source = ACCEPTANCE, overrides: Partial<BuildOptions> = {}) {
  return buildSequence(layoutSequence(compile(source)), {
    ...OPTIONS,
    ...overrides,
  });
}

function find(
  elements: ReturnType<typeof build>,
  id: string,
): Record<string, unknown> {
  const found = elements.find((element) => element.id === id);
  if (!found) throw new Error(`no element ${id}`);
  return found as Record<string, unknown>;
}

describe("looksLikeSequence", () => {
  test("recognises the header, indented or not", () => {
    expect(looksLikeSequence("sequenceDiagram\n  a->>b: hi")).toBe(true);
    expect(looksLikeSequence("  sequenceDiagram\n  a->>b: hi")).toBe(true);
  });

  test("recognises a header behind frontmatter", () => {
    expect(
      looksLikeSequence("---\ntitle: Handshake\n---\nsequenceDiagram\na->>b: hi"),
    ).toBe(true);
  });

  test("leaves a flowchart to the flowchart reader", () => {
    expect(looksLikeSequence("flowchart TD\n  a --> b")).toBe(false);
  });

  test("is not fooled by prose that mentions the word", () => {
    expect(looksLikeSequence("a sequenceDiagram is a kind of diagram")).toBe(false);
  });
});

describe("compileSequence", () => {
  test("reads the acceptance case as written", () => {
    const plan = compile(ACCEPTANCE);

    expect(plan.title).toBe("Query path");
    expect(plan.autonumber).toBe(true);
    expect(plan.participants).toEqual([
      { id: "User", label: "User", kind: "actor" },
      { id: "Edge", label: "Edge Proxy", kind: "participant" },
      { id: "Auth", label: "Auth Service", kind: "participant" },
      { id: "DB", label: "Vector Store", kind: "participant" },
    ]);
  });

  test("keeps the messages in the order they were written", () => {
    const messages = messagesIn(compile(ACCEPTANCE).items);

    expect(messages.map((message) => message.label)).toEqual([
      "POST /v1/query (Bearer Token)",
      "Validate JWT",
      "200 OK (Claims)",
      "Similarity Search (k=5)",
      "HNSW Index Scan",
      "Top-K Embeddings",
      "200 JSON Payload",
      "401 Unauthorized",
      "401 Error",
    ]);
  });

  test("numbers the messages when autonomy is asked for", () => {
    const messages = messagesIn(compile(ACCEPTANCE).items);
    expect(messages.map((message) => message.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  test("leaves messages unnumbered by default", () => {
    const plan = compile("sequenceDiagram\n  a->>b: hi");
    expect(plan.autonumber).toBe(false);
    expect(messagesIn(plan.items)[0]!.number).toBeUndefined();
  });

  test("can switch autonumber off part-way", () => {
    const plan = compile(
      "sequenceDiagram\n  autonumber\n  a->>b: one\n  autonumber off\n  a->>b: two",
    );

    const messages = messagesIn(plan.items);
    expect(messages[0]!.number).toBe(1);
    expect(messages[1]!.number).toBeUndefined();
  });

  test("reads a reply as dashed and a call as solid", () => {
    const messages = messagesIn(
      compile("sequenceDiagram\n  a->>b: call\n  b-->>a: reply").items,
    );

    expect(messages.map((message) => message.dashed)).toEqual([false, true]);
  });

  test("reads the bare arrow styles a model sometimes writes", () => {
    const messages = messagesIn(
      compile("sequenceDiagram\n  a->b: one\n  b-->a: two").items,
    );

    expect(messages.map((message) => message.dashed)).toEqual([false, true]);
  });

  test("takes activation from the sign on the arrow", () => {
    const messages = messagesIn(
      compile("sequenceDiagram\n  a->>+b: start\n  b-->>-a: done").items,
    );

    expect(messages[0]!.activates).toBe(true);
    expect(messages[1]!.deactivates).toBe(true);
  });

  test("creates a participant on first use and upgrades it when declared", () => {
    const plan = compile(
      "sequenceDiagram\n  a->>b: hi\n  actor A as Alice\n  a->>b: again",
    );

    expect(plan.participants).toEqual([
      { id: "a", label: "a", kind: "participant" },
      { id: "b", label: "b", kind: "participant" },
      { id: "A", label: "Alice", kind: "actor" },
    ]);
  });

  test("reads a note over one participant", () => {
    const plan = compile("sequenceDiagram\n  a->>b: hi\n  Note over a: thinking");
    const note = plan.items.find((item) => item.kind === "note");

    expect(note).toEqual({
      kind: "note",
      over: ["a"],
      label: "thinking",
      side: "over",
    });
  });

  test("reads a note over a pair, and a note beside one", () => {
    const plan = compile(
      "sequenceDiagram\n  a->>b: hi\n  Note over a,b: both\n  Note left of a: before\n  Note right of b: after",
    );
    const notes = plan.items.filter((item) => item.kind === "note");

    expect(notes).toHaveLength(3);
    expect(notes[1]).toMatchObject({ over: ["a"], side: "left" });
    expect(notes[2]).toMatchObject({ over: ["b"], side: "right" });
  });

  test("reads alt with an else, and a loop nested inside it", () => {
    const plan = compile(ACCEPTANCE);
    const alt = plan.items.find((item) => item.kind === "fragment");

    expect(alt).toBeDefined();
    if (alt?.kind !== "fragment") return;

    expect(alt.operator).toBe("alt");
    expect(alt.sections.map((section) => section.label)).toEqual([
      "Token Valid",
      "Token Expired",
    ]);

    const loop = alt.sections[0]!.items.find((item) => item.kind === "fragment");
    expect(loop).toBeDefined();
    if (loop?.kind === "fragment") {
      expect(loop.operator).toBe("loop");
      expect(loop.sections[0]!.label).toBe("Retry on Timeout (Max 3)");
    }
  });

  test("reads opt, and an alt with no else", () => {
    const plan = compile(
      "sequenceDiagram\n  opt Maybe\n    a->>b: hi\n  end\n  alt Only\n    a->>b: again\n  end",
    );
    const fragments = plan.items.filter((item) => item.kind === "fragment");

    expect(fragments).toHaveLength(2);
    if (fragments[0]?.kind === "fragment") {
      expect(fragments[0].operator).toBe("opt");
    }
    if (fragments[1]?.kind === "fragment") {
      expect(fragments[1].sections).toHaveLength(1);
    }
  });

  test("lets the answer's own title win over the one in the text", () => {
    const plan = compile(
      "sequenceDiagram\n  accTitle: Refunds\n  a->>b: hi",
      "From the answer",
    );
    expect(plan.title).toBe("From the answer");
  });

  test("takes a title from accTitle when no option is given", () => {
    const parsed = compileSequence("sequenceDiagram\n  accTitle: Refunds\n  a->>b: hi");
    expect(parsed.ok && parsed.plan.title).toBe("Refunds");
  });

  test("takes a title from frontmatter", () => {
    const parsed = compileSequence(
      "---\ntitle: Handshake\n---\nsequenceDiagram\n  a->>b: hi",
    );
    expect(parsed.ok && parsed.plan.title).toBe("Handshake");
  });

  test("refuses a diagram with no title rather than inventing one", () => {
    const parsed = compileSequence("sequenceDiagram\n  a->>b: hi");
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("needs a title");
  });

  test("refuses text that is too long before reading it", () => {
    const parsed = compileSequence("x".repeat(MAX_SEQUENCE_TEXT + 1));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("too long");
  });

  test("refuses a fragment left open, naming the line that opened it", () => {
    const parsed = compileSequence(
      "sequenceDiagram\n  alt Yes\n    a->>b: hi",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 2");
      expect(parsed.error).toContain("never closed");
    }
  });

  test("refuses an else that belongs to no alt", () => {
    const parsed = compileSequence(
      "sequenceDiagram\n  a->>b: hi\n  else Nope",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("line 3");
  });

  test("refuses an else inside a loop", () => {
    const parsed = compileSequence(
      "sequenceDiagram\n  loop Again\n  else Nope\n  end",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("not to a \"loop\"");
  });

  test("refuses an end that closes nothing", () => {
    const parsed = compileSequence("sequenceDiagram\n  a->>b: hi\n  end", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("line 3");
  });

  test("refuses an operator it cannot draw, by name", () => {
    for (const word of ["par", "critical", "break", "rect", "box"]) {
      const parsed = compileSequence(
        `sequenceDiagram\n  ${word} One\n  a->>b: hi\n  end`,
        { title: "T" },
      );

      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toContain(`"${word}"`);
    }
  });

  test("refuses activate and deactivate, which the arrows already say", () => {
    const parsed = compileSequence(
      "sequenceDiagram\n  a->>b: hi\n  activate b",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("\"activate\"");
  });

  test("refuses the cross and open arrow styles by name", () => {
    const parsed = compileSequence("sequenceDiagram\n  a-x b: hi", { title: "T" });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("-x");
  });

  test("refuses a note over more than a pair", () => {
    const parsed = compileSequence(
      "sequenceDiagram\n  a->>b: hi\n  Note over a,b,c: all",
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("one participant or a pair");
  });

  test("refuses a note with no words", () => {
    const parsed = compileSequence("sequenceDiagram\n  a->>b: hi\n  Note over a:", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("needs some words");
  });

  test("refuses a line it cannot read as any statement", () => {
    const parsed = compileSequence("sequenceDiagram\n  a->>b: hi\n  nonsense", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toContain("line 3");
      expect(parsed.error).toContain("nonsense");
    }
  });

  test("refuses a diagram with no messages", () => {
    const parsed = compileSequence("sequenceDiagram\n  participant A", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("no messages");
  });

  test("refuses a fragment with nobody in it", () => {
    const parsed = compileSequence("sequenceDiagram\n  alt Nothing\n  end", {
      title: "T",
    });

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("no participants");
  });

  test("refuses more participants than a diagram can read", () => {
    const declared = Array.from(
      { length: 13 },
      (_, index) => `  participant P${index}`,
    ).join("\n");
    const parsed = compileSequence(
      `sequenceDiagram\n${declared}\n  P0->>P1: hi`,
      { title: "T" },
    );

    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.error).toContain("too many participants");
  });
});

describe("layoutSequence", () => {
  test("places participants left to right, in the order declared", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));

    expect(layout.participants.map((entry) => entry.id)).toEqual([
      "User",
      "Edge",
      "Auth",
      "DB",
    ]);

    for (let index = 1; index < layout.participants.length; index++) {
      const previous = layout.participants[index - 1]!;
      const current = layout.participants[index]!;
      expect(current.x).toBeGreaterThan(previous.x + previous.width);
    }
  });

  test("puts every participant box below the heading", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));

    for (const participant of layout.participants) {
      expect(participant.y).toBeGreaterThanOrEqual(HEADER_HEIGHT);
      expect(participant.lifeline).toBe(participant.x + Math.round(participant.width / 2));
    }
  });

  test("runs a lifeline under every participant", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));

    expect(layout.lifelines).toHaveLength(4);
    for (const [index, lifeline] of layout.lifelines.entries()) {
      expect(lifeline.x).toBe(layout.participants[index]!.lifeline);
      expect(lifeline.height).toBeGreaterThan(0);
    }
  });

  test("drops each message a row below the last", () => {
    const layout = layoutSequence(
      compile("sequenceDiagram\n  a->>b: one\n  b->>a: two\n  a->>b: three"),
    );

    const [first, second, third] = layout.messages;
    expect(second!.y - first!.y).toBe(48);
    expect(third!.y - second!.y).toBe(48);
  });

  test("keeps a message to itself on one lifeline", () => {
    const layout = layoutSequence(compile("sequenceDiagram\n  a->>a: think\n  a->>b: hi"));
    expect(layout.messages[0]!.x1).toBe(layout.messages[0]!.x2);
  });

  test("draws a message from the sender's lifeline to the receiver's", () => {
    const layout = layoutSequence(compile("sequenceDiagram\n  a->>b: hi"));
    const [a, b] = layout.participants;

    expect(layout.messages[0]).toMatchObject({
      x1: a!.lifeline,
      x2: b!.lifeline,
      from: "a",
      to: "b",
    });
  });

  test("spans a fragment across the participants it touches", () => {
    const layout = layoutSequence(
      compile(
        "sequenceDiagram\n  participant A\n  participant B\n  participant C\n  A->>B: one\n  alt Yes\n    A->>B: two\n  end",
      ),
    );
    const [a, b, c] = layout.participants;
    const fragment = layout.fragments[0]!;

    // A and B are inside; C is not.
    expect(fragment.x).toBe(a!.x - 8);
    expect(fragment.x + fragment.width).toBe(b!.x + b!.width + 8);
    expect(c!.x).toBeGreaterThan(fragment.x + fragment.width);
  });

  test("nests an inner fragment inside the one it is written in", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));
    const outer = layout.fragments[0]!;
    const inner = layout.fragments.find(
      (fragment) => fragment.operator === "loop",
    );

    expect(inner).toBeDefined();
    if (!inner) return;

    expect(inner.x).toBeGreaterThan(outer.x);
    expect(inner.x + inner.width).toBeLessThan(outer.x + outer.width);
    expect(inner.y).toBeGreaterThan(outer.y);
    expect(inner.y + inner.height).toBeLessThan(outer.y + outer.height);
  });

  test("rules off an else with its words", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));
    const alt = layout.fragments[0]!;

    expect(alt.dividers).toHaveLength(1);
    expect(alt.dividers[0]!.label).toBe("Token Expired");
  });

  test("opens an activation bar on a + and closes it on a -", () => {
    const layout = layoutSequence(
      compile(
        "sequenceDiagram\n  a->>+b: start\n  b->>b: work\n  b-->>-a: done",
      ),
    );

    expect(layout.bars).toHaveLength(1);
    const bar = layout.bars[0]!;
    const b = layout.participants[1]!;

    expect(bar.x).toBe(b.lifeline - 5);
    expect(bar.y).toBe(layout.messages[0]!.y);
    // Three rows apart: the bar covers the work in between.
    expect(bar.height).toBe(layout.messages[2]!.y - layout.messages[0]!.y);
  });

  test("runs an unclosed bar to the bottom of the diagram", () => {
    const layout = layoutSequence(
      compile("sequenceDiagram\n  a->>+b: start\n  b->>b: work"),
    );

    expect(layout.bars).toHaveLength(1);
    expect(layout.bars[0]!.height).toBeGreaterThanOrEqual(16);
  });

  test("gives a note its own row between two messages", () => {
    const layout = layoutSequence(
      compile("sequenceDiagram\n  a->>b: one\n  Note over a,b: a long thought\n  a->>b: two"),
    );

    const note = layout.notes[0]!;
    expect(note.y).toBeGreaterThan(layout.messages[0]!.y);
    expect(layout.messages[1]!.y).toBeGreaterThan(note.y + note.height);
  });

  test("keeps everything inside the artifact it reports", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));

    for (const participant of layout.participants) {
      expect(participant.x).toBeGreaterThanOrEqual(0);
      expect(participant.x + participant.width).toBeLessThanOrEqual(layout.width);
      expect(participant.y + participant.height).toBeLessThanOrEqual(layout.height);
    }
    for (const fragment of layout.fragments) {
      expect(fragment.x).toBeGreaterThanOrEqual(0);
      expect(fragment.x + fragment.width).toBeLessThanOrEqual(layout.width);
      expect(fragment.y + fragment.height).toBeLessThanOrEqual(layout.height);
    }
    for (const message of layout.messages) {
      expect(Math.min(message.x1, message.x2)).toBeGreaterThanOrEqual(0);
      expect(Math.max(message.x1, message.x2)).toBeLessThanOrEqual(layout.width);
    }
  });

  test("is the same on every run", () => {
    const plan = compile(ACCEPTANCE);
    expect(layoutSequence(plan)).toEqual(layoutSequence(plan));
  });

  test("keeps the title it was given", () => {
    expect(layoutSequence(compile(ACCEPTANCE)).title).toBe("Query path");
  });
});

describe("buildSequence", () => {
  test("leads with one frame, named after the diagram", () => {
    const [first] = build();

    expect(first!.type).toBe("frame");
    expect(first!.name).toBe("Query path");
    expect(first!.frameId).toBeNull();
  });

  test("puts every other element inside the frame", () => {
    const [frame, ...rest] = build();

    expect(rest.length).toBeGreaterThan(0);
    for (const element of rest) {
      expect(element.frameId).toBe(frame!.id);
    }
  });

  test("draws an actor as an ellipse and everyone else as a box", () => {
    const elements = build();

    expect(find(elements, `${PREFIX}-p-User`).type).toBe("ellipse");
    expect(find(elements, `${PREFIX}-p-Edge`).type).toBe("rectangle");
  });

  test("binds each participant's label to its shape", () => {
    const elements = build();
    const shape = find(elements, `${PREFIX}-p-Edge`);
    const label = find(elements, `${PREFIX}-pt-Edge`);

    expect(label.text).toBe("Edge Proxy");
    expect(label.containerId).toBe(`${PREFIX}-p-Edge`);
    expect(label.autoResize).toBe(false);
    expect(shape.boundElements).toEqual([
      { id: `${PREFIX}-pt-Edge`, type: "text" },
    ]);
  });

  test("draws one dashed lifeline per participant, with no arrowheads", () => {
    const elements = build();
    const lifelines = elements.filter((element) =>
      String(element.id).startsWith(`${PREFIX}-l-`),
    );

    expect(lifelines).toHaveLength(4);
    for (const lifeline of lifelines) {
      const points = lifeline.points as number[][];

      expect(lifeline.type).toBe("line");
      expect(lifeline.strokeStyle).toBe("dashed");
      expect(points[0]).toEqual([0, 0]);
      expect(points[1]![0]).toBe(0);
      expect(points[1]![1]).toBeGreaterThan(0);
    }
  });

  test("draws a message as an arrow between two lifelines", () => {
    const elements = build();
    const arrow = find(elements, `${PREFIX}-m-0`);
    const points = arrow.points as number[][];

    expect(arrow.type).toBe("arrow");
    expect(arrow.endArrowhead).toBe("arrow");
    expect(arrow.strokeStyle).toBe("solid");
    expect(arrow.startBinding).toBeNull();
    expect(arrow.endBinding).toBeNull();
    expect(points).toHaveLength(2);
    expect(points[0]).toEqual([0, 0]);
    expect(points[1]![0]).toBeGreaterThan(0);
    expect(points[1]![1]).toBe(0);
  });

  test("draws a reply dashed", () => {
    const elements = build();
    // The third message is `Auth-->>-Edge` inside the alt.
    expect(find(elements, `${PREFIX}-m-2`).strokeStyle).toBe("dashed");
  });

  test("loops a message to itself out and back", () => {
    const elements = build();
    // The fifth message is `DB->>DB`.
    const arrow = find(elements, `${PREFIX}-m-4`);

    expect(arrow.points).toEqual([
      [0, 0],
      [46, 0],
      [46, 22],
      [0, 22],
    ]);
  });

  test("numbers a message label when autonumber is on", () => {
    const elements = build();
    expect(find(elements, `${PREFIX}-m-0-label`).text).toBe(
      "1. POST /v1/query (Bearer Token)",
    );
  });

  test("draws the fragment, its tab and the words on the tab", () => {
    const elements = build();
    const box = find(elements, `${PREFIX}-f-0-box`);
    const tab = find(elements, `${PREFIX}-f-0-tab`);
    const label = find(elements, `${PREFIX}-f-0-tab-label`);

    expect(box.type).toBe("rectangle");
    expect(tab.type).toBe("rectangle");
    expect(label.text).toBe("alt Token Valid");
    expect(label.containerId).toBe(`${PREFIX}-f-0-tab`);
  });

  test("rules off an else with a dashed line and its words", () => {
    const elements = build();
    const line = find(elements, `${PREFIX}-f-0-d-0`);

    expect(line.type).toBe("line");
    expect(line.strokeStyle).toBe("dashed");
    expect(find(elements, `${PREFIX}-f-0-d-0-label`).text).toBe("Token Expired");
  });

  test("draws an activation bar as a filled box on the receiving lifeline", () => {
    const elements = build();
    const bar = find(elements, `${PREFIX}-bar-0`);

    expect(bar.type).toBe("rectangle");
    expect(bar.backgroundColor).toBe("#f1f3f5");
  });

  test("draws a note as a dashed box with its words inside", () => {
    const elements = build(
      "sequenceDiagram\n  a->>b: one\n  Note over a,b: careful\n  a->>b: two",
    );
    const note = find(elements, `${PREFIX}-note-0`);
    const label = find(elements, `${PREFIX}-note-0-label`);

    expect(note.type).toBe("rectangle");
    expect(note.strokeStyle).toBe("dashed");
    expect(label.text).toBe("careful");
  });

  test("reserves the frame with the same key whichever part is asked for", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));
    const alone = buildSequence(layout, { ...OPTIONS, part: "frame" });
    const whole = buildSequence(layout, { ...OPTIONS, part: "all" });
    const contents = buildSequence(layout, { ...OPTIONS, part: "contents" });

    expect(alone).toHaveLength(1);
    expect(alone[0]!.index).toBe(
      frameIndexFor(OPTIONS.requestId!, OPTIONS.workerId!),
    );
    expect(whole[0]!.index).toBe(alone[0]!.index);

    for (const element of contents) {
      expect((element.index as string) >= (alone[0]!.index as string)).toBe(true);
    }
  });

  test("can be drawn into a frame the supervisor already made", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));
    const [frame] = buildSequence(layout, { ...OPTIONS, part: "frame" });
    const contents = buildSequence(layout, { ...OPTIONS, part: "contents" });

    expect(contents.some((element) => element.type === "frame")).toBe(false);
    for (const element of contents) {
      expect(element.frameId).toBe(frame!.id);
    }
  });

  test("numbers its contents after the frame, in emission order", () => {
    const elements = build();
    const indices = elements.slice(1).map((element) => element.index as string);

    expect([...indices].sort()).toEqual(indices);
  });

  test("is the same on every run, so a turn can be replayed", () => {
    expect(build()).toEqual(build());
  });

  test("reports a size the packer can place beside a flowchart", () => {
    const layout = layoutSequence(compile(ACCEPTANCE));

    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(HEADER_HEIGHT);
  });
});
