# Prospector: calls, visits and its pages

Three ways to reach a business: email, a call, a visit. Prospector sends the emails. **A person makes every call and
every visit**, with Prospector's research in hand. Nothing here dials, texts or travels, and nothing is recorded from a
call except what the person writes down.

## The pages

| Page | Address | The question it answers |
| --- | --- | --- |
| Home (`home.tsx`, `ways.tsx`) | `/app/agents/prospector` | Who should we win today? How many are ready to email, call and visit, and one press for each. |
| A draft campaign (`compose.tsx`) | `…/campaigns/[id]` | Say who. I'll write to them. The whole campaign on one page; each word and number opens its setting. |
| Read it (`read.tsx`) | `…/campaigns/[id]?step=ask` | Here's what Avery gets. The email at full size, the offer, a word to Prospector, and the others. |
| A running campaign (`campaign.tsx`) | `…/campaigns/[id]` | Who wrote back? Then the replies; pace, email, every number and settings are doors. |
| Accounts (`accounts.tsx`) | `…/accounts` | Every business and where it stands. Who to call, who to visit and who replied are views of this list. |
| Accounts, to call (`calls.tsx`) | `…/accounts?view=call`, `&account=<id>` for one | Who to call. Then: who to ask for, the number, what to say, what is known, how it went. |
| Accounts, to visit (`visits.tsx`) | `…/accounts?view=visit`, `&account=<id>` for one | Which doors, in what order. Then: who to ask for, what to open with, what to look for, what happened. |
| Accounts, spotted (`spotted.tsx`) | `…/accounts?view=spotted` | What the watches found on their own, and the four switches (`07-watches.md`). |
| Conversations (`conversations.tsx`) | `…/conversations` | Who is waiting on you. What moves on its own is under it. |
| Playbook (`strategy.tsx`) | `…/strategy` | From a stranger to a walkthrough, by each way. Then a door to each part, walkthrough hours and the monthly limit among them. |
| Activity, Performance (`activity.tsx`) | `…/prospector?view=activity`, `?view=performance` | What happened; what came of it. Views of the agent's own page, as every agent has. |
| How a campaign works (`guide.tsx`) | `…/guide` | One made-up campaign, then the steps. |

**Playbook parts and setup** (`strategy-form.tsx`, one form for both). What decides the most comes first: the kinds of business
as short choices, the pace as three numbers. Every other setting is one line, "Size: Any size", that opens to its control with what it
means inside; one that is needed and empty opens itself. Never put a paragraph above a control. The words the Owner agrees to
before Prospector starts are the exception: they are always shown in full.

**Buildings, sparingly.** A list shows a small violet icon for the kind of business. A drawn building stands only on the home's
three ways, a call, a door and an empty list, small and in the corner.

**One page for each thing** (December 27, 2026). `/calls`, `/visits`, `/activity`, `/example` and `/walkthroughs` were second
pages for something another page already had; each now redirects into that page. Before adding a page here, look for the one
it would be a view of.

The setup screens for who, which and when are as they were (`campaign-setup.tsx`), one press behind the one page. The
start on the one page is the same `launch` as before: only the Owner has it, and it carries the hash of exactly what is
shown. The buildings are drawings of a kind of place (`public/art/buildings`), never a picture of the business.

## Who is listed (`convex/lib/prospector/touches.ts`)

**Never**: a customer, a Sales account, a business on the do-not-contact list or with an opt-out from anyone there, a
number on the suppression list, one paused or set aside, one outside the strategy's industries or size, or placed
outside the area. The same reasons hold when a page is opened by its address.

**Calls**, up to 12 a day, best first: a call back that is due (always added); someone who wrote back; an email with no
answer after a day; no email address found; not emailed yet. Left out until it changes: a business whose first email is
about to go, one emailed in the last day, one with no whole US number. "Now" means a weekday between 8 and 6 where they
are; it is not a claim about their hours.

**Visits**: up to 5 doors within 6 miles of one another, around whichever has the nearest neighbours. Before any is on
the map, the ZIP code with the most. A business needs a street, not only a town. The order is the shortest way through,
going on from the last door visited that day. Keeping a trip (`planTrip`, up to 10 stops) looks up the ones with no place
on the map yet: only the street address is sent, to the Census Bureau's public lookup (`lib/geocode.ts`).

**The cool-down** holds Prospector's emails. A call or a visit within 14 days of its last email is the same approach, so
it is allowed; after that the business rests with everything else.

## What each outcome does (`prospectorTouches.record`, an Owner's or a manager's)

| Outcome | What follows |
| --- | --- |
| Wants a walkthrough | To Sales, once. If they had written back, it joins the opportunity their reply makes, with the whole conversation. Otherwise a new inquiry from Prospector with what was said, what was seen at the door and the research. It is kept as the team's words, never as an email that arrived. Sales may email them only if the person says they agreed (permission source `verbal`). The time is picked in Sales. |
| Call back later | The emails stop. It waits for its day, and is a task until someone calls. |
| No answer | Tried again after 2 business days, three times at most. The emails carry on. |
| Met someone | The emails stop; the team carries it. Back on the call list after a week. |
| Left a flyer | Nobody was spoken with, so the emails carry on. Not suggested for a visit for 30 days. |
| Not interested | The do-not-contact list, exactly as in Accounts. Never listed again for any of the three. |

Every one is a row in `prospectorTouches` (who, when, how it ended, the note) and an event in Activity. What the lists
read is on the business itself (`prospectorOrganizations.byHand`). Both are in the export and deletion catalogs.

## What to say

`openingLine` uses only what is known and allowed: the caller's first name, the business's name in the strategy, the
published services it may offer, the town, a reply, or an email that really went. No price, no claim, nothing about other
clients. "Good to know" shows facts (not estimates or low-confidence ones), each with its source. What isn't known is
said to be missing: "The office manager" when no name was found, never a made-up one.

## Rollout and rollback

Every new field is optional and the new table starts empty: no migration. Nothing is sent, called or charged on deploy.
Rolling back leaves the rows in place, unread.

## Checks

- `convex/prospectorTouches.test.ts`: who is and isn't listed, each outcome, the trip, companies kept apart.
- `tests/visual/prospector-agent.mjs`: every page's presses in a browser; it fails if a page asks a map service.
- `tests/visual/app.mjs <dir> prospector`: the pictures. The answers in `tests/fixtures/prospectorTouches.json` are written
  by the first with `PROSPECTOR_TOUCHES_OUT`.
