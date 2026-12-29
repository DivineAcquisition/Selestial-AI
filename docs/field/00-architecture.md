# Field Operations: architecture

Field Operations is how a visit's day runs: the cleaner's visit page (task link or My Work), check-in and time,
the checklist and photos, issues from the crew, Quality's review of the submission, the office's Live Jobs map,
board and list, and the customer's visit link. It extends the records Dispatch, Quality and Care already keep.
It adds no second scheduler, customer database or Quality engine, and no second map provider.

The visit (one `jobs` row and its `assignments`) is the unit of execution and review.

## Six dimensions, kept apart

Every visit carries six states. Each is read from its own records (`convex/lib/field/states.ts`) and never
inferred from another:

| Dimension | From | Values |
|---|---|---|
| Assignment | `assignments`, approvals | unassigned, awaiting approval, offered, partly accepted, accepted |
| Execution | `jobs.status`, `completionReportedAt` | scheduled, in progress, submitted, completed, cancelled |
| Quality | `qualityReviews`, `qualityRuns` for the current round | not submitted, pending, reviewing, needs evidence, concern, needs a decision, complete, **blocked**, **failed** |
| Payment (Owner, Manager) | `invoices` | not invoiced, unpaid, paid, refunded |
| Cleaner pay (Owner, Manager) | `earnings` | not calculated, unreviewed, approved, paid |
| Customer response | `retentionFeedback` | no feedback, satisfied, concern |

A blocked or failed review is shown as "Not reviewed" and never as passed. Completing a visit approves no pay.
Location is never proof of work.

"Needs attention" (`attentionOf`) lists each reason a person is needed. The next action (`nextActionOf`) is
one step with one owner (Dispatch, Quality, Care, Sales, the crew, or you), so agents never send competing
messages about one visit.

## Records added

`convex/lib/field/schema.ts`. All new fields are optional, so no existing row needs a migration.

- `timeEntries`: work sessions (check-in to check-out) and breaks. Each records the server's receipt time and,
  separately, the time the phone reported. `startPosition` and `endPosition` are taken once per action, only
  when the phone gives them. Nothing tracks continuously. A cleaner cannot have two open work sessions
  (`refuseOverlap`). The sweep flags `checkout_missing`. Nothing is closed or deducted automatically.
- `timeCorrections`: the cleaner's request, or the office's own correction, plus the decision and the
  before/after values. The `revision` field stops a stale correction from overwriting a newer change. No
  recorded time may be more than 5 minutes ahead of now, whether a cleaner asks or the office corrects it
  directly. A session or break that was never recorded is refused when it overlaps one of the same kind
  already recorded on the cleaner's visit, both when it is asked for and when it is approved, so Team Pay
  never counts the same minutes twice.
- `cleanerAccounts`: a My Work sign-in bound to one cleaner in one company.
- `properties.geo` and `geoMiss`: the Census geocoder's point for the exact address string.
- `jobs.customerAccess`: access details the customer sent from their visit link.
- `jobReports.category`, `urgency`, `canContinue`, `owner`, `afterSubmission`.
- `companies.fieldOps`: emergency phone and guidance, customer prep, and the check-out grace period.

All three new tables are in `companyDeletion.ts`, `exportTables.ts` and `erase.ts`.

## The cleaner

The shared visit layer is `convex/lib/field/visit.ts`. Task links (`convex/links.ts`) and My Work
(`convex/myWork.ts`) both call it, so both enforce the same checks.

- **Flow:** accept, read the instructions, check in, work through the checklist, add photos, report issues, submit.
- **Checklist:** snapshotted per visit (`jobs.checklistTemplate` records the template version), shown area by
  area. A skip needs a reason. Each change sends the answer the client last saw (`revision`, `expected`). A
  conflicting edit is refused and names who changed the item. See `01-checklists.md`.
- **Photos:** each upload shows its own progress and offers retry. A photo counts only once the server has it
  ("Received"). The page says plainly that a connection is needed; offline use is not supported.
- **Issues:** there are 8 categories (`convex/lib/field/issues.ts`). Each has one owner and a "meanwhile"
  step. A damage or safety report is always urgent and opens a Quality concern. Running late uses the delay
  path. An acknowledgment is shown as "seen, not a resolution". The company's emergency guidance and phone
  number appear above the form.

### Task links

Task links are scoped, signed, expiring and revocable. GET requests never change anything, so previews and
link scanners cannot mutate. Reassigning a visit revokes the former cleaner's links. A focused link
(checklist or one photo kind) cannot record time or report issues; `fullJobLinkOnly` refuses with "Not
allowed". A leaked link exposes only its own visit, and access details only on a full job link.

### My Work

- **Routes:** `/work`, `/work/connect`, `/work/[companyId]`, `/work/[companyId]/visit/[assignmentId]`.
- **Sign-in:** required, with no-store headers.
- **Binding:** made from the cleaner's portal link (the token travels in the URL hash) when the sign-in's
  verified email matches the cleaner's email on file, or after a one-time code confirmed on the portal in
  the last half hour.
- **Limits:** one live binding per cleaner. The office can disconnect it from the cleaner's profile. An
  ended engagement makes it read-only.
- **Access:** the cleaner's own assignments and time only, never office permissions (`cleanerQuery` and
  `cleanerMutation` in `convex/lib/builders.ts`).

## Office: Dispatch › Live Jobs

- **Reads:** `api.fieldOps.day({from, to})` returns the visits (Dispatch's live row plus field facts), a
  summary, filters, the coverage layer, and pause states.
- **The open visit:** `api.fieldOps.visit` supplies the panel (below). Permissions are applied there: access
  instructions, customer access and time records are Owner/Manager only, and pay amounts are Owner only.
- **Actions:**
  - Dispatch's existing crew actions
  - `dispatchOps.decideReport`
  - `fieldTime.decide` and `fieldTime.correct`
  - `quality.reviewNow`, `fieldOps.retryReview`
  - `fieldOps.locate`
  - `fieldOps.shareVisitLink`: issues the link and shows it; nothing is sent.
- **Address state:** the day, filters, view and selected visit (`?visit=<jobId>`) live in the URL, so the
  selection survives a change of view, a reload and a shared link. Every change is a `router.replace` that keeps
  whatever else is in the address. What was asked for shows at once and the address follows.

### The open visit

A selected visit is docked at the right edge with the map, board or list live beside it
(`src/components/app/screens/dispatch/live/inspector.tsx`). It is a labelled region, not a dialog.

- **First screen:** who, what, where and the arrival window; how it stands in a few words; the next action with its
  owner and time, what is in the way, and one action this role may take; each cleaner and open place; tasks done.
  The rules are plain functions in `live/glance.ts`. They read the server's own facts and claim nothing else:
  accepting is not arriving, ticking every task is not finishing, and the booked time is never an ETA.
- **Sections:** Visit, Progress and Quality (`live/drawer.tsx`), and Activity (`live/timeline.tsx`). Activity is one
  line through time: what was recorded and each message's delivery above "Now", and what is expected below it, headed
  as not having happened. Then the messages word for word.
- **Opening:** a card, a pin, the chooser at a shared address, or a link. Nothing else opens one, and no update
  changes which is open. Opening writes nothing and sends nothing.
- **Moving on:** another card or pin swaps the visit in place. Previous and Next follow the list as filtered (on the
  board, down each column). One that leaves the filter stays open, says so with a way back, and Next goes on from
  where it was. Changing the day closes it; a link to a visit on another day opens it and offers that day.
- **One visit at a time:** there is one `fieldOps.visit` subscription. Until it answers, the day's own row for that
  visit is shown, never another visit's. Drafts, open rows, photos and a revealed customer link go with the visit,
  and with a change of company or role.
- **Something typed and not saved** (`live/drafts.tsx`) is asked about in the panel before the visit changes or closes.
- **Not available:** a removed visit, another company's, or a link that names none all say the same neutral words.
- **Room:** 448px, or 352px where that leaves the page too little. The width is reported as `--app-inspector-width`,
  which the page and the Chat button make room for. With less room, or a short screen, it is a bottom sheet: the same
  sheet the map's list uses, so there are never two. It steps aside for the full record and comes back as it was.
- **Keyboard:** a visit opened with the keyboard takes it; a click leaves it on the card. Escape closes the nearest
  thing first, and the keyboard returns to the visit's card or pin.
- **Checked by** `tests/journey/live-jobs.journey.ts` (a real browser over the real functions), `live-jobs.test.tsx`,
  `live/glance.test.ts` and `live/logic.test.ts`.

There is no booking number to show: visits have only an internal id, so none is shown.

### Map

- **Rendering:** Google Maps JavaScript API (`src/lib/app/maps.ts`), using the browser key address search
  already uses. HTML markers in an OverlayView, with shapes that read without colour, a Quality badge, and
  screen-reader labels. Pure grid clustering; one marker per property, with several visits listed
  (`src/components/app/screens/dispatch/live/logic.ts`).
- **View:** fitted only when the day changes or on "Fit visits", so background updates keep the zoom and the
  selection. When a visit docks beside the map its middle stays put, a hidden pin is brought in no further than it
  takes, and closing puts the map back unless a person moved it. The board and list hand it back where it was left.
- **Layers:** Visits, Needs attention, Service coverage, Team assignments, Quality. Coverage circles are drawn
  as configured and labelled as straight-line distance. ZIP lists are described, not drawn.
- **Points:** come only from the Census geocoder (US government data, which may be stored) or from Google
  address search when the address was entered. Nothing is placed at a ZIP or city centroid. Unmapped visits
  appear under "Address needs attention" with the reason.
- **Failure:** with no key, a refused key (`gm_authFailure`) or a load failure, the page says so and shows the
  list. Nothing is blocked.

## Quality

- Every valid submission enqueues a durable, deduplicated review run (`enqueueQualityRun`, keyed by job and
  round).
- New evidence or a complaint after submission enqueues `evidence_added`; a concluded review is marked
  reopened and goes back to a person.
- The review records the standard's version (`standard.asOf`).
- Blocked runs (Quality paused, plan or credits) and failed runs stay visible as "Not reviewed". The Owner
  sees how to resume Quality. "Retry" is keyed to the minute, so a double click creates one run.

## Customer visit link

`purpose: "visit"` care links (`convex/retentionCare.ts` `visitPage`) show:

- the arrival window, status and how to prepare
- a way to send access details: stored on the job and never shown back
- a reschedule request: a Care handoff that says "has not moved yet"
- payment, when an invoice is open
- feedback

Excluded: crew names, internal notes, access instructions and pay. Agreements are per sale, not per visit
(`docs/agreements/00-architecture.md`, "Per sale"), so the visit link does not show them.

The link stays open for the company's link days (Retention settings, at least 3), counted from the visit's
scheduled end, so a link shared weeks ahead still works on the day and for feedback afterwards. It is never
shorter than those days counted from when it was shared.

## Background jobs

- `fieldGeo.sweep` runs every 30 minutes and locates the properties of the coming week's visits, a few at a
  time. Misses are not retried for 1 hour (unavailable) or 7 days (no match).
- `fieldTime.sweep` runs every 30 minutes. It gives anyone checked in to a visit under way (one that started
  in the last two days) the open session their check-in started, if they have none. That covers cleaners who
  were checked in when time records shipped, so nothing has to be run by hand. It also flags open sessions
  that are past the end of the visit plus the grace period.
- `fieldTime.backfillOpenSessions` does the same for older visits. Run it by hand, and only if it is needed.
