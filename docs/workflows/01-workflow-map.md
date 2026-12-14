# Workflow map (AI Elements)

> The three Workflows sections now edit on the builder canvas ([11](11-builder-canvas.md)), and their "How it works"
> list has no Map choice. The read-only map below is still used for Dispatch's cover sequence in Coverage & Escalations.

A workflow can be read as a list or as a map. Both are drawn from one definition, so they always agree. The
first one shipped is Dispatch's cover sequence: **Dispatch → Playbook → Coverage & Escalations → "When a
confirmed cleaner drops out"**, with a **List | Map** choice above it.

## What an owner sees

- **List** (the default, and the only view on narrow screens): the steps in order. A step that branches or loops
  opens to "What happens next", for example "Declined or no answer: Find who can take it".
- **Map**: the same steps top to bottom, with each way forward drawn and labelled with its outcome. Selecting a
  step (click, or Tab to it and press Enter) opens it beside the map: what it does, what is fixed and why, and where
  each outcome goes. The map is read-only: nothing can be dragged, joined, deleted or sent from it.

The sequence reads the Playbook's values as they are being edited (answer window, asking several cleaners at once,
how many) and the permissions as they stand. Change "Find cover when a cleaner drops out" to Propose and an
approval step appears; set it to Off and the visit goes straight to a person; let Dispatch ask Recruiter for an
urgent hire and that step appears after "Comes to you".

## Where the code is

| Piece | File |
| --- | --- |
| The definition and its checks (pure, no React) | `src/lib/app/workflow-graph.ts` |
| The layout, with dagre (loaded only with the map) | `src/lib/app/workflow-layout.ts` |
| Dispatch's cover sequence, from settings and permissions | `src/lib/app/dispatch-flows.ts` |
| List or map, with the map loaded on first use | `src/components/app/agentic/workflow-view.tsx` |
| The map | `src/components/app/agentic/workflow-map.tsx` |
| AI Elements pieces, adapted (Apache-2.0) | `src/components/ai-elements/` (see its README for what changed) |
| Where it shows | `src/components/app/screens/dispatch/playbook.tsx` (`CoverSequence`) |

`coverFlow` describes what `coverJob` in `convex/lib/dispatch/workflow.ts` does today. It does not run anything,
and it invents nothing: each step and branch is a path in that function. Change one and change the other.

A definition is checked by `flowProblems`: exactly one start, nothing leading back to it, every step reachable,
every non-end step has a way forward, every branch names its outcomes, and every step can reach an end (so no
loop is without a way out). The cover sequence is tested sound at every permission level.

## Dependencies

| Package | Version | Licence | Why |
| --- | --- | --- | --- |
| `@xyflow/react` | 13.1.0 (exact) | MIT | The canvas under AI Elements |
| `@dagrejs/dagre` | 3.1.5 (exact) | MIT | Top-to-bottom layout, routing loops around steps |

The map, its CSS (`base.css`, not React Flow's theme) and both packages load only when someone opens the map: one
chunk of about 300 KB, 104 KB compressed, that no page loads up front (checked in the production build). A test
keeps dagre, React Flow and AI Elements out of the modules every Playbook imports.
React Flow 13 hands `onNodesChange` a changeset rather than an array; AI Elements' registry code was written for
12, and the copy here is updated for 13.

## Accessibility

- The list is the default and works with any screen reader; the map is never the only way to read a workflow.
- On the map, Tab moves through the steps in reading order (not drawing order), each step is announced as its kind,
  title and summary, and Enter opens it. The open step is announced through a polite live region.
- Map controls have plain names ("Zoom in", "Show the whole workflow"). The wheel scrolls the page, not the map.
- Selection is shown by a border and ring as well as colour. Movement respects reduced motion.

## How it was checked

- `npx vitest run src/lib/app/workflow-graph.test.ts src/lib/app/dispatch-flows.test.ts`: the checks, reading
  order, layout (top to bottom, no overlaps, every link routed, the same every time), the cover sequence at every
  permission level, and that the list's modules never import the map's libraries.
- `node tests/interaction/run.mjs`: in Chromium, the map shows the same number of steps as the list, labels the
  loop back, fits its box, Tab walks the steps in order, Enter opens one with its outcomes beside the map (never
  over it), going back to the list removes the map, nothing is sent, and a phone gets the list only.

## Not done yet

Editing on the map (insert, reorder, reconnect), the inspector in the chat panel, Activity mode (the path a live
run is on, which `Edge.Animated` is kept for), and every workflow other than Dispatch's cover sequence.
