# Labelling a reference

A label is a few words about what a reference is doing in your board — not a
description of what it looks like. It is read by people and by the agent, and it
is the only thing the agent knows about an image: nothing is uploaded, nothing is
sent off to be looked at.

Write it for the person who will forget why it is here in three weeks.

## The vocabulary

Start from one of these when it fits. The agent groups by them, so using them
consistently is what makes a board sort itself.

| Facet | What belongs here |
| --- | --- |
| `layout` | The structure of a screen or page: grids, columns, spacing, alignment and white space, and where things sit relative to each other. Filed for its composition rather than for what it shows. |
| `typography` | Lettering: typefaces, type size, weight, hierarchy, spacing between letters and lines, and treatments such as all caps or condensed faces. |
| `colour` | Palette and tone: swatches, combinations, gradients, contrast, and the feeling a colour range sets. Two colours chosen to sit beside each other belong here. |
| `imagery` | Pictures as pictures: photography, illustration, icons and collage, and the treatment of an image itself when the picture is the point. |
| `texture` | Surface and material: paper grain, fabric, concrete, paint and print finish. Anything whose interest is how it would feel. |
| `product` | An object or thing being shown: a physical item, packaging, or a piece of interface presented as the subject rather than as a layout. |
| `interaction` | How something works: flows, screens, states, components and interface patterns. A sketch of a flow belongs here. |

The list is a starting point, not a taxonomy to be policed. Labels are free text.

## Say what you mean by it

A label is most useful when it records intent or judgement, because that is the
part nobody can recover from the image.

| Write | Rather than | Because |
| --- | --- | --- |
| the grid I want | a screenshot of a grid | The image is already visible; the opinion is not. |
| too corporate | blue rectangle | Names the reaction you will need to remember. |
| feels like a 70s catalogue | old poster | Gives the agent a comparison instead of a category. |
| the onboarding flow | screen | Says what job the reference is doing. |

Two things worth avoiding: a label that repeats what the image plainly shows, and
a label so long it cannot be read on the canvas. Labels are capped at 120
characters; a badge on the canvas shows the start of one, so the first few words
carry the most weight.

## Not every label resolves

Many good labels name no facet — "too corporate" is one. That is fine. The label
stays exactly as you wrote it and simply stays out of every group. Do not bend a
label to fit the vocabulary: the vocabulary is there to help, and a forced fit is
worse than an honest misfit.

## How the agent uses it

- **Exact and word matches are settled in code.** Writing `typography`, or a
  label containing `grid`, needs no model call at all.
- **Everything else is one judgement.** The remaining labels go to the model in a
  single request, which picks a facet for each and, separately, says whether any
  facet fits at all.
- **Unsure answers are left alone.** A label that lands between thresholds is not
  placed in a group. The board never quietly fills with guesses.
- **Your words are never rewritten.** The facet is a grouping key; the label you
  typed is what is shown, and it is what you edit.

Changing a label moves the reference the next time the agent runs. It never
rewrites the board on its own.
