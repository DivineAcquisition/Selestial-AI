# Customer Care: handle a client's complaint

Care's first workflow, and the first one after the canvas redo (see [11-builder-canvas.md](11-builder-canvas.md)). It
is built on the canvas in Care Setup's **Workflows** section
(`/app/agents/customer-care/care-setup#workflows`). Like the others, it changes nothing until staff turn on
Workflows for the company and the Owner publishes.

## What Care already did, and what is now the Owner's to set

When a client reports a problem with the work, Care already:

1. acknowledges them and promises an update by a time;
2. opens the Retention recovery case that Quality reviews;
3. sends a check-in when the promise falls due, as long as the review is still open;
4. hands a serious concern (safety, damage, theft, injury, conduct) to the Owner and promises a call back;
5. holds any return offer for that client until the complaint is resolved ([09-cross-agent.md](09-cross-agent.md)).

With the Playbook, the update interval is Care Setup's `updateEveryHours`. Updates repeat until the review finishes,
and the Owner's check on a serious concern is 4 hours.

The workflow makes the schedule the Owner's, in `companies.complaintRule`:

| Setting | Meaning | Limits |
| --- | --- | --- |
| `waits` | Hours to the first promised update, then the wait before each check-in. The last wait is how long Care waits after the last check-in before it comes to you. | 1 to 7 waits (so up to 6 check-ins); each 1 hour to 3 days, whole hours |
| `seriousHours` | Hours promised for the Owner's check on a serious concern | 1 to 24, whole hours |

Starting from the Playbook, the draft is four waits of Care's update interval and 4 hours.

What stays fixed, whatever is drawn:
- the words Care writes. They are the same functions as before (`acknowledgmentWords`, `checkInWords`, `addedWords`
  in `lib/clientCare/complaintRule.ts`), and never offer a refund, credit, discount, free visit or re-clean, and
  never admit fault;
- Care's permissions: `care.complaint_intake` and `care.send_update` still ask first unless the Owner allowed them;
- the review with Quality and Retention;
- the hold on return offers;
- STOP, and a person taking the request over.

## Running

- When Care acknowledges a complaint, the request is pinned to the published revision (`careRequests.complaintRule`)
  and counts its check-ins (`complaintCheckIns`). Later publishes don't change it.
- When a promise falls due and the review is still open (`lib/clientCare/workflows.ts#followThrough`), Care sends
  the next check-in, under `care.send_update`, and promises the next wait.
- After the last check-in's wait, the request moves to Waiting on you. The reason names the workflow and revision.
- Requests acknowledged without a pin follow the Playbook as before.
- A paused workflow pins nothing new. Requests already pinned keep their schedule.
- Deleting the workflow clears `companies.complaintRule`.

## The canvas

The palette offers only Care's real steps:

| Group | Item |
| --- | --- |
| Trigger | A client reports a problem (always here) |
| Comms | Acknowledge and open the review (always here; two ways forward: A concern about the work / A serious concern) |
| Comms | Send a check-in (up to 6) |
| Actions | Straight to the Owner (always here, on the serious way; its hours) |
| Timing | Wait (hours or days) |
| Endings | With the Owner; Comes to you |

`src/lib/app/builder/complaint.ts` compiles the drawing into `{ waits, seriousHours }`. It refuses these in words:
- a check-in without a Wait right before it;
- two Waits in a row;
- no Wait after the last check-in;
- the serious way going anywhere but the Owner.

Then the backend's own checks run (`complaintProblem`).

## Test run

`lib/workflows/complaintSim.ts` walks a fictional client (Dana Test, +1 555 010 0142) through seven cases:
- the review runs long;
- the review finishes;
- the client writes again;
- a serious concern;
- a return offer held until resolution;
- the client replies STOP;
- a person takes over.

It checks the words against `NEVER_SAID` and checks that nothing is sent after STOP or a takeover. It also checks
that no check-in goes by itself while updates ask first, and that a serious concern is never promised a time. It
reads and writes nothing.

## Where else it shows

- **All workflows** lists the complaints under review, with Take over and Hand back to Care
  (`clientCare.takeOver`, `clientCare.handBack`).
- **Chat:** `draft_complaint_handling` edits the draft under `care.configure`. Publishing still needs the Owner's
  button.

## Tests

- `convex/workflowsCare.test.ts`
- `convex/lib/workflows/complaintSim.test.ts`
- the complaint contract in `catalog.test.ts`
- `src/lib/app/builder/builder.test.ts`
- `src/lib/app/complaint-flow.test.ts`
- three harness checks (Care Workflows Outline, Care Workflows canvas, All workflows Take over)
