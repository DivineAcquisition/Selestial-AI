# Presenter scenarios: Prospector and the team objective

Both move only through the product's own doors (`convex/lib/presenter/kit.ts`). Advance never approves, starts,
revises or books anything: those are the presenter's steps, done in the normal UI.

## Prospector (`convex/lib/presenter/scenarios/prospector.ts`)

| Step | Who | What earns it |
| --- | --- | --- |
| Finds and researches clinics | Agent | Prospector's own batch; organizations researched |
| Finds the buyer and verifies | Agent | A contact verified `valid` |
| Owner reviews the first email | Presenter | The `prospector_outreach` approval approved in Approvals |
| The email goes | Agent | The send loop (every five minutes, inside the business's sending hours) settles it sent |
| Walkthrough reply | External | Delivered to the thread's own reply address through `internal.salesInbound.receive` |
| Handed to Sales | Agent | The account owned by Sales with an opportunity |

What is simulated on the demo, and only there (`presenterEnvironment().state === "demo"`):

- **Provider answers.** Prospector's one network door (`lib/prospector/providers/transport.ts`) answers from
  `lib/presenter/prospectorDemo.ts`: three fictional clinics on `.example` domains in Juniper's service area, with
  Hunter-shaped answers. One address answers "unknown", so Prospector refuses to write to it. Hunter's status reads
  "Simulated on the presenter demo"; Hunter, Apollo and the clinics' "websites" are never fetched.
- **The outreach mailbox.** Connecting Gmail needs Google's consent screen, so the scenario records a simulated
  mailbox on `outreach@juniper-cleaning.example` with no credentials (`convex/presenterProspector.ts`). Sending
  through it writes to the demo outbox and settles **sent, never delivered** (`prospectorSend.simulateSend`).
- **The reply domain.** Replies come back on `reply.juniper-demo.example` (`lib/sales/replyAddress.ts`).

Off the demo none of this applies: Hunter reads its own key and approval, the reply domain is `SALES_REPLY_DOMAIN`,
and an unsafe demo or sandbox sends nothing. Prospector's release gate still holds on the demo: a batch queued before
the general release (December 18, 2026) is cancelled, as everywhere.

## Team objective (`convex/lib/presenter/scenarios/team.ts`)

| Step | Who | What earns it |
| --- | --- | --- |
| Owner starts the plan | Presenter | The objective becomes active |
| Sales and Retention start together | Agent | Agent runs for both on the objective |
| Dispatch confirms room | Agent | The `capacity` step completes from the schedule's free cleaner time |
| Marketing's launch waits | Agent | The `launch` step reads waiting, with the reason |
| Owner sets the ad planning ceiling | Presenter | A new plan revision (Change → Ad planning ceiling) |
| Result moves | Presenter | A recurring plan booked in Sales is counted once |

The plan is the product's own (`lib/objectives/plan.ts teamFor`), with "former customers first" so Retention takes part:
the demo has no recurring plans to protect yet. The ad planning ceiling bounds what Marketing plans; turning ads on and
spending still need their own authorization, and the launch step's actions never include activation or budget changes.

Found while building it, and fixed in the product:

- Dispatch's capacity check added up unstaffed visit time as if it were free cleaner time
  (`lib/objectives/order.ts`). It now counts available time less committed and unstaffed visits.
- A recurring plan's creation, change, pause, resumption or end didn't wake a revenue objective, which waited for the
  15-minute sweep. Those events now check it at once (`lib/events.ts OBJECTIVE_EVENTS`).
- On the demo, agent runs an objective started went to the model runtime and failed for lack of a key. The runtime now
  uses the stand-in model wherever the backend answers only with prepared responses.
