# Dispatch: the Residential playbook

One set of rules for visits at homes that an Owner looks over, edits and turns on. Nothing changes for a company until
its Owner turns it on. Offices, commercial sites and short-term rentals never follow it, and the company's own rules
underneath are never written by it, so turning it off is a full undo.

Built from operating practices a residential cleaning company described. It holds none of that company's data, names or
settings, and needs none of its tools.

## Where it lives

| What | Code |
|---|---|
| The preset, and laying it over the company's rules for one visit (`forVisit`) | `convex/lib/dispatch/residential.ts` |
| Every value, its default (off) and its limits | `convex/lib/dispatch/policy.ts` |
| Preview, apply, edit, turn off | `convex/dispatchPlaybook.ts` |
| The example timelines and text counts | `convex/lib/dispatch/cadence.ts` |
| Questions to a cleaner, each once per visit | `convex/lib/dispatch/prompts.ts` |
| The Owner's words for a text | `convex/lib/dispatch/texts.ts` |
| Who is asked first, by weights | `ranking.ts` (the sums), `rankingFacts.ts` (what is read) |
| Miles and drives | `travel.ts` |
| Screen: Dispatch › Playbook › Visits at homes | `src/components/app/screens/dispatch/residential-playbook.tsx` |

`companies.residentialPlaybook` keeps `on`, the revision, who changed it and when, and the rules. Every path that reads
Dispatch's rules for a visit asks `forVisit(ctx, company, job)`, so offers, reminders, the no-check-in steps, photos,
Quality's baseline and the screens all see the same ones.

## The preset

| When | What happens | What stops it |
|---|---|---|
| Offer | 15 minutes to answer, then the next cleaner | An answer; the visit covered |
| Cover offer | 10 minutes (5 or more), from when the text went | A published callout rule keeps its own time |
| Accepted | Confirmation with the job link; the checklist link once, when there is a checklist | |
| 24 hours before | "Are you still good for…?" Four hours without an answer opens a task. Silence takes nobody off a visit | Any answer |
| 2 hours before | The reminder. The one every company already has, so a visit already reminded is not reminded again | A check-in |
| 30 minutes before | "Are you on your way?" with on my way, running late, can't make it | They already said |
| 15 minutes before | Live Jobs says nobody has heard they left. No second text, not a no-show | They already said, or were never asked |
| 10, 15, 30 minutes after | Ask the cleaner, tell a person, a no-show can be decided | A check-in; a new ETA starts them over from it |
| Photos | Off. The Owner can ask for them, or require a number from the crew together or from each cleaner | |

A step whose time had passed when the cleaner took the visit, or when the Owner turned the step on, is skipped: a late
replacement gets one confirmation and what is still ahead, never a backlog. All of the cleaner's texts about a visit go
under one permission, "Send reminders and confirmations". On Ask me first each waits in Approvals and is checked again
when approved, and again when it is sent.

Customers are not texted from here. A published workflow ("Remind a customer of a visit") stays in charge of that, and
the preview names each published workflow that touches the same visits.

## What a cleaner says

Accepting, reconfirming (`assignments.reconfirmed`), leaving (`departed`), a new time (`late`) and arriving (`checkIn`)
are separate facts, each with its time and how it was said: their link, a text, My Work or the office. "On my way" alone
is never lateness. With a time past the arrival window it is also an ETA, and the customer's update is drafted for a
person, naming that one cleaner. A "yes" by text answers a question only when one was asked, no offer is open and only
one visit was asked about; anything else goes to a person.

## Who is asked first

Every hard rule runs before ranking and again when an offer is accepted. A building's own crew, the customer's usual
cleaner and whoever cleaned for them before stay ahead. Only cleaners alike in those are compared:

| Part | Weight | From 0 to 1 |
|---|---|---|
| Close by | 30 | Straight-line miles from their nearest other visit that day: 1 next door, 0 at 25 miles |
| Rating | 25 | Average of customer ratings on visits they were on, once there are 3 |
| Lighter week | 25 | Hours booked that week against the company's weekly mark (40 when it is off) |
| Reliability | 20 | Half offers accepted (once 5 are counted), half check-ins on time (once 5 are counted) |

Unknown or too few counts as the average of the cleaners it is known for; known for nobody, the part is left out.
Undelivered offers, visits the company cancelled and records under dispute never count. A cleaner's home is not on
record, so distance is only ever from another visit. Up to 25 cleaners are compared for one visit. The candidate list and
Dispatch's proposal show each part.

## Time between visits

60 minutes, plus the drive when both addresses are on the map: Google's time from the last seven days when it is on file
(`googleTravel`), otherwise an estimate (straight line × 1.3, at 25 mph, rounded up to five minutes). When an address
isn't on the map only the 60 minutes are kept, and the reason says so. Two visits at one home need no time between them.
The preview counts who this would leave out of visits in the next two weeks. Online booking still offers times by the
company's own buffer.

## Setup

1. Texting, links and permissions as in `04-verification.md`. Nothing new to configure and no migration to run.
2. Dispatch › Playbook › **Visits at homes**: read the examples, change anything, turn it on. Owners only.
3. If "Send reminders and confirmations" is on Ask me first, every one of these texts waits for approval. The screen says
   so before anything is turned on.
4. Dispatch › Overview says how many of the next two weeks' visits are ready, and what the others need.

## Rollout

1. Deploy. New fields are optional and off, so every company keeps its rules, reminders and offers as they are.
2. On the test backend with `TEST_RECIPIENTS`, turn it on for one company, book a two-cleaner visit at a home for the
   next day, and compare what is sent with the example on the screen.
3. Turn it on for one real company with reminders on Ask me first. Approve a day's texts by hand.
4. Then let reminders go on their own.

## Rollback

- **One company**: Turn off, on the same screen. Homes go back to the company's rules at once, booked visits included.
  Offers already out keep the time they gave. What was set is kept, and each save is in Change history.
- **One step**: switch it off and save.
- **The code**: turn the playbook off for each company first, then put back the older functions and **keep this
  `convex/schema.ts`**. Rows written since hold values the older schema doesn't know (`residentialPlaybook`, `reconfirmed`,
  `departed`, `prompts`, a `contact` with no `contactedAt`, and the `reconfirm` and `departure_check` messages), and Convex
  refuses a deploy whose schema doesn't match the stored rows. This has not been rehearsed on a deployment.

## Changes every company gets

These are fixes, not settings:

- The no-check-in steps count from one clock: the later of the arrival window and the latest ETA. A no-show can no longer
  be declared before a cleaner's ETA.
- A cleaner counts as asked only when the provider took the text. Paused, refused or held is "nobody asked them", and no
  no-show follows.
- The missing-check-in text now needs the "Send reminders and confirmations" permission. Where that is on Ask me first or
  Off, it waits for approval or doesn't go; the operator is still told on time.
- Changing a cleaner's number closes the links texted to the old one, except where they have already checked in, and stops
  anything still waiting to go there. A task lists the visits to send new links for.
- "On my way" by text is recorded as leaving, no longer sent to a person as an unclear delay.
- The late draft for a customer gives no reason nobody gave ("on the last job"), and on a crew says which cleaner.
