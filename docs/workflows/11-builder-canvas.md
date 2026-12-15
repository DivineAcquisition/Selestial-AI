# The workflow builder: a canvas with the agent's own steps

The owner asked for the builder to be redone around the canvas: "it's supposed to act as drag and drop, with
selection items like Action, Comms: essential actions relevant to the agent". Each Workflows section
(Dispatch, Sales, Recruiter, and since then Care and Retention) now edits its workflow on a canvas, in place of the form.

## What a person sees

- **The palette** (left): what this agent can do, grouped as:
  - **Triggers**: what starts it;
  - **Actions**: what the agent does;
  - **Comms**: messages it sends or drafts;
  - **Timing**: waits between steps;
  - **Endings**: where it finishes.

  Drag an item onto the canvas, or choose it to add it where it usually goes. An item the workflow already has as
  often as it can says so, and can't be dragged.
- **The canvas** (middle): the steps, joined top to bottom.
  - Dropped just under a step, an item goes in after it, and what follows moves down to make room. Under a step that
    goes two ways, the left or right half picks the way.
  - Dropped in open space, it waits to be joined.
  - Drag from the dot under a step to the top of another to join them. Select a step or a join and press Delete to
    take it off; the steps either side close up.
  - Steps marked **Always here** (the trigger, the endings, Dispatch's offer) stay.
  - Tidy up lays the steps out again.
  - The canvas grows with the workflow, up to the window's height, so its steps stay readable. If a long workflow
    still won't fit at a readable size, it opens at the trigger. After an edit, the view stays where the person is
    working and follows a newly added step. The rest of the workflow is a drag away, or the fit button shows all of
    it.
- **The selected step** (right): its own settings, where each way forward leads (a list to choose from, so nothing
  needs dragging), and Take off.
- **The Outline**: the same steps as a list, each with its settings and the same controls. It is the only view on a
  narrow screen, and a choice beside Canvas on a wide one. It is the path for a keyboard or a screen reader.
- **What the agent can't run yet**: below the builder, in words, for anything drawn that the agent doesn't do. Save
  stays off until the list is empty.

## Each agent's steps

| Workflow | Trigger | Actions | Comms | Timing | Endings |
| --- | --- | --- | --- | --- | --- |
| Dispatch: callout cover | A cleaner drops out (every drop-out, or only close to the visit) | Offer the visit to cleaners (answer time, how many asked; two ways forward: Someone accepts / Nobody accepts) | Care drafts a customer update (on the accepts way only) | none | Covered; Comes to you |
| Sales: quote follow-up | A quote is sent (which kinds of work) | none | Send a quote reminder (up to 4) | Wait (hours, days, business days from the message before) | Comes to you |
| Recruiter: application reminders | The application link is sent | none | Send an application reminder (up to 5) | Wait (hours or days from the step before) | Comes to you |
| Care: complaint handling ([12](12-complaint-handling.md)) | A client reports a problem | Straight to the Owner (serious way; hours) | Acknowledge and open the review (two ways: A concern about the work / A serious concern); Send a check-in (up to 6) | Wait (hours or days) | With the Owner; Comes to you |
| Retention: return offers ([13](13-return-offers.md)) | Retention looks daily (days since the last service; offers a week) | You approve it (two ways: They answer or book / No answer) | Prepare the return offer; Send one follow-up (at most one) | Wait (days; at most one) | With you; No answer |

The palette offers only what the agent already does. Nothing on it is new execution.

## How a drawing becomes what the agent runs

The canvas edits a graph: steps, their settings, and joins between them. Each workflow's spec in `src/lib/app/builder/`
compiles that graph into the settings the agent already runs, the same ones the form saved:

- `quote.ts` turns it into `{ kinds, steps }`: each Wait before a reminder becomes one step.
- `applications.ts` turns it into `{ hours }`. On the canvas, each wait counts from the step before it. Recruiter
  keeps each reminder's time from the link, so the waits are added up.
- `callout.ts` turns it into `{ offerMinutes, withinHours, maxAttempts, careUpdate }`. Care's update is on when its
  step is on the Someone accepts way.

Anything else is refused in words, for example:
- a lone Wait;
- a reminder with no Wait before it;
- a step that isn't joined;
- a loop back to an earlier step;
- Care's update on the Nobody accepts way;
- a number outside the agent's own limits.

The backend checks the saved settings again, as before. The reminder wording stays in the designer under the
builder, shared by every reminder.

Unchanged:
- the Test run;
- Review and publish;
- pinned runs;
- pause, resume and delete;
- the chat tools.

They all work on the same settings. The read-only "How it works" list stays under the builder, with every guard the
agent always keeps. Its Map choice is gone, since the builder is the map.

## Where the code is

| Piece | File |
| --- | --- |
| The graph, its edits and the shape checks (pure) | `src/lib/app/builder/model.ts` |
| Each workflow's palette and compiler | `src/lib/app/builder/{callout,quote,applications}.ts` |
| Palette, Outline and the selected step | `src/components/app/workflows/builder/workflow-builder.tsx` |
| The canvas (React Flow via AI Elements, with dagre for the first layout; loaded on first use) | `src/components/app/workflows/builder/builder-canvas.tsx` |

Step positions are kept while the page is open. They aren't saved: what is saved is the agent's settings, and the
canvas lays them out again next time.

## Checks

- `src/lib/app/builder/builder.test.ts`:
  - every workflow's settings draw and read back unchanged;
  - Add, Take off and Join;
  - Recruiter's waits add up;
  - each refusal, in words;
  - React Flow and dagre stay out of what the Playbook loads up front.
- Harness, "builder canvas":
  - a Wait and a reminder dragged under the last reminder become a third reminder, and the draft sends it;
  - Add puts Care's update on the right way, Delete takes it off, and the offer stays;
  - on a phone, the Outline has no sideways scroll.
- The existing Dispatch, Sales and Recruiter Workflows checks now edit through the Outline, and send the same drafts
  as before.
