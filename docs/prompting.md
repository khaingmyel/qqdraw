# Prompting the agent

The agent is a drawing hand, not a chatbot. It reads one sentence or two and
draws what it says, in front of you, at the view you are looking at. The clearer
the sentence, the less of it is guesswork.

## Say what to draw, not how

Write the thing you want to see, the way you would ask someone standing at the
same board.

| Instead of                             | Say                            |
| -------------------------------------- | ------------------------------ |
| "create a rectangular node diagram"    | "a checkout flow"              |
| "please generate an illustration of …" | "a cat asleep on a windowsill" |
| "I need a table with 18 columns …"     | "the periodic table"           |

Words like "node", "generate", "illustration" and "please" carry nothing the
agent can draw. Naming the subject and the shape of it does.

## Three shapes of ask

Most requests are one of three things, and the agent picks by what you asked
for:

- **A picture.** Something you would draw: a shape, an object, a scene, a figure,
  a few words. "a big circle in the centre", "a sun over some clouds",
  "write hello".
- **A system.** Something made of parts and the relationships between them: an
  architecture, a process, a plan, a comparison. "the architecture of Shopify",
  "how a bill becomes law", "a study plan for calculus".
- **A change.** Something that is already on the board: "make it bigger", "move
  the wheel left", "colour the body blue", "delete the roof".

If you want a picture of a system rather than a diagram of one, say so: "sketch
a shopfront", not "the architecture of a shop".

## Placing things

You never give coordinates. One of these does the job:

- **An anchor** — centre, top, bottom left, and so on.
- **A fraction of the view** — "in the top right quarter" is `top-right`.
- **A size** — small, medium, large, full, relative to what you can see.

If you say nothing about position, the agent chooses one. If you leave a whole
set of items unplaced — "the twelve months" — code lays them out in rows rather
than stacking them.

## Changing what is there

Select the thing first, then say what to do to it. "This", "it" and "that" mean
the selection:

- Select a shape, then: "make it bigger", "move it left", "colour it blue".
- Select a shape, then: "rename it to Checkout". That rewrites the label inside
  it rather than drawing a word next to it.
- Select a shape, then: "delete it". Its label and its arrows go with it.

The agent also reads the whole board, so you can name something instead of
selecting it: "move the wheel under the car". If what you named is not there, it
draws it rather than bending the nearest thing into it.

## Tables

A table is a grid, addressed by column and row. Ask for it by name — "a weekly
timetable", "a seating chart", "a scoreboard", "the periodic table" — and say how
many columns and rows it has if that is not obvious. Cells you do not fill stay
blank, which is how a real table has gaps.

## Getting a better drawing

- **Say what it is made of.** "A cat" is fine; "a cat: round head, two pointed
  ears, an oval body, whiskers" gets closer to the cat you pictured.
- **Name the style only when it matters.** "A dashed rule under the title" is
  useful. "A beautiful diagram" is not something the agent can act on.
- **Ask again if it is wrong.** A turn that drew something can be undone in one
  click, then asked again. The model varies between runs, so a second ask is a
  real option rather than a repeat of the same answer.
- **One thing at a time.** A turn is a sentence or two. A page of requirements is
  a conversation, and a conversation belongs in the prompt, not in one message.

## What it will not do

- It does not ask clarifying questions. If a request is vague, it picks the
  conventional reading and draws that.
- It does not edit in a way that only half-works: an edit moves a box with its
  label and its arrows.
- It does not draw off-screen. Everything is clamped to what you can see, so pan
  to where you want it before asking.
- It does not assume the request is about software. A recipe, a timeline and a
  seating plan are drawn the same way an architecture is.

## Trying it first

Three suggestions sit above the prompt box when it is empty. They are there to
show one ask of each shape — a list, a flow, a table — and they fill the box
rather than sending, so you can change them before asking.
