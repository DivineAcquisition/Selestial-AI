# Calendar: architecture

Calendar is the company's central scheduling workspace at `/app/calendar`, directly under Approvals in
the persistent sidebar (Home, Approvals, Calendar, Inbox, Chat). It stays visible whichever department
is selected. Dispatch › Schedule stays the specialized staffing view; both read the same jobs and
assignments, so a change made in one shows in the other.

This document is the audit (phase 1) and the plan the later phases follow. It records what the code
does, traced on November 23, 2026, where that differs from comments and older documents.

## Owner decisions (November 23, 2026)

| Question | Decision |
|---|---|
| Delivery | Phase by phase. Pause for review after phase 2 and after phase 4. |
| New records | Business events (meetings, manual appointments, members' unavailable time), onboarding and training sessions, scheduled quality inspections. Consultations are walkthroughs (assessments), not a new record. |
| Access | Every role opens Calendar. Office sees visits, crews and cleaners' availability, and Dispatch's own due dates; not interviews, walkthroughs, inspections, private events, members' time or applicant details. Office reschedules visits, as in Dispatch (decided November 23, 2026, superseding "Office cannot reschedule"); a recurring series and Calendar's own events stay with Owners and Managers. Owners and Managers see and change what they can already change elsewhere. |
| Notifications on a reschedule | The confirmation lists who would be told under existing rules (customer, crew), all on by default; the person may turn a recipient off before saving. |
| Members' availability | Owners and Managers get optional weekly working hours and unavailable blocks, used for conflicts on business events, walkthroughs, interviews, training and inspections. Interview slots stay as they are. |
| Google Calendar | Business events are mirrored through the existing `googleCalendarLinks` mapping, Selestial being the source of truth, outside edits flagged. |
| Needs attention | A collapsible right rail that shares its space with the event panel. |
| Grid | Built in-house over Dispatch's components; no calendar library. |
| `/app/schedule` | Keeps redirecting to Dispatch › Schedule. |
| Training | Led by an Owner, Manager or designated trainer; new hires from `onboardingHandoffs` attend. Attendance counts toward onboarding only when a person marks it. |
| Inspections | Done by an Owner, Manager or lead cleaner. They block that person's time and link to the property, the visit inspected and the quality case when there is one. |

## What is scheduled today

| Record | Table | Time fields | Index for a range read | Shown in | Changed by |
|---|---|---|---|---|---|
| Visit (one-time, recurring, commercial, office, turnover) | `jobs` | `startsAt`, `endsAt`, `arrivalWindowMinutes`, `hardDeadlineAt` | `by_company_start` | Phase 2 | `jobs.reschedulePreview` / `jobs.reschedule` (`lib/dispatch/reschedule.ts`), `jobs.cancel`, `assignments.*` |
| Correction visit | `jobs` with `recovery` | as above | as above | Phase 2 | as above, arranged by Retention, staffed by Dispatch |
| Crew | `assignments` | from the job | `by_company_job` | Phase 2 | `assignments.offer/release/recordAnswer` |
| Recurring series (Clients) | `servicePlans` | `cadence`, `startsOn`, `startTime`, `bookedThrough` | `by_company_*` | Phase 2 (projections) | `servicePlans.skipVisit/pause/resume/end/changeSeries` (Manager+, `expectedRevision`) |
| Recurring series (Sales) | `recurringPlans`, `recurringPlanVersions`, `planVisits` | `cadence`, `arrivalMinute`, `generatedThrough` | `planVisits.by_company_job` | Phase 2 (projections) | `plans.skipVisit/pause/resume/end/changeFuture` |
| Interview | `interviews` | `startsAt`, `endsAt` once confirmed | none by time (added: `by_company_start`) | Phase 2 | `interviews.schedule`, `interviews.cancelTime` (Manager+) |
| Interviewer free time | `interviewSlots` | `startsAt`, `endsAt` | `by_company_start` | Phase 2 | `interviews.addSlots/removeSlot` |
| Walkthrough (and consultation) | `assessments` | `scheduledAt`, `durationMinutes` | none by time (added: `by_company_scheduled`) | Phase 2 | `assessments.request`, `assessments.schedule` |
| Cleaner time off | `timeOff` | `startsAt`, `endsAt` | per cleaner only (added: `by_company_end`) | Phase 2 | `availability.*`, cleaner portal |
| Cleaner date exceptions | `availabilityExceptions` | `date`, minutes | per cleaner only (added: `by_company_date`) | Phase 2 | `cleanerProfile.*` |
| Cleaner weekly hours | `availabilityWindows` | weekday, minutes | per cleaner | Phase 2 (Team view) | `availability.*` |
| Dated work | `tasks` | `dueAt` | `by_company_status_due` | Phase 2 (Deadlines, off by default) | each agent's workflow |
| Sales follow-ups | `salesFollowUps` | `dueAt` | `by_company_status_due` | Phase 2 (Deadlines) | Sales |
| Agreement renewals | `agreements.lifecycle.renewalOn` | date | `by_company_renewal` | Phase 2 (Deadlines, by agreement access) | Agreements |
| Connected calendar busy time | `googleBusy` | blocks | `by_company_calendar` | Phase 2 (External) | `googleCalendar.refreshBusy` (every 10 min) |
| Events on Google calendars shown | `googleEvents` | `startsAt`, `endsAt`, `allDay` | `by_company_calendar` | December 30, 2026 (External, on by default) | `googleCalendar.refreshEvents` (every 10 min) |

Not scheduled anywhere today, built in phase 3: business events and members' unavailable time,
training sessions, inspections, members' weekly hours.

## Findings that shape the build

1. **Two live recurrence systems.** `servicePlans` (Clients) books 28 days ahead through
   `lib/clients/plans.ts:bookAhead` and stamps `jobs.planId`. Sales plans book 56 days ahead through
   `lib/sales/plans.ts:generateVisits`, link through `planVisits.jobId` and do **not** set
   `jobs.planId`. Neither is legacy. Calendar reads both and generates nothing: projected occurrences
   come from each system's own pure helper (`seriesDays`; `cadenceDates` with the version rules), start
   after that plan's own boundary (`bookedThrough` / `generatedThrough`), and are never shown as booked.
2. **`servicePlans` local times ignore daylight saving.** `instantOn` in `lib/clients/plans.ts` adds
   fixed minutes to local midnight, so on a clock-change day a plan's visit is booked an hour off. Sales
   plans use `localInstant`, which is correct. To be fixed and tested in phase 4.
3. **Rescheduling is `jobs.reschedule`** (any role, version-checked when crew is affected). It re-checks
   each accepted cleaner and reopens a place rather than double-booking, texts cleaners, records
   `job.rescheduled`, and never tells the customer. Calendar uses the same `planMove`/`commitMove`; the
   customer notice and the per-recipient choice are added in phase 4. Calendar's own entry point was
   Manager+ at first; since November 23, 2026 Office reschedules from Calendar too, as in Dispatch.
4. **Moving one occurrence of a Sales plan** moves the job only; `planVisits.state = "moved"` is never
   set. Calendar must read a moved Sales visit as its job's time, not the plan's.
5. **Google Calendar sync is a sweep, not a reaction.** No job or interview mutation queues a sync; the
   10-minute `googleCalendar.sweep` rebuilds the plan (jobs from yesterday to 60 days ahead, confirmed
   interviews). So Calendar never waits on Google and keeps working without it. Gaps found:
   `cancelInterviewTime` leaves the Google event in place (the interview goes back to `proposed`, which
   the stale check does not catch); a job moved past 60 days keeps its old Google event; `edited` is
   never detected. Phase 5 fixes the first two and queues a sync after a Calendar change.
6. **Scopes.** Calendar access is `calendar.calendarlist.readonly`, `calendar.events` and
   `calendar.freebusy`. External calendars are read as free/busy only, so Calendar shows them as
   "Busy" and can show nothing more. No broader scope is requested.
7. **Detail panel.** `?open=job:<id>` opens the shared panel for jobs, approvals and tasks. Calendar
   reuses it for visits and tasks, and opens interviews, walkthroughs and agreements on their own pages
   until phase 3 adds panels for them.

## Data model

Calendar keeps no copy of any record. `convex/calendar.ts:range` reads each source for a bounded date
range (at most 45 days) and returns `Item`s (`convex/lib/calendar/model.ts`):

- stable `key` (`<table>:<id>`, plus the date for a projection) and `source` (table and id);
- `kind`, `layer` and `timing` — appointment, proposed, due, availability or projected, never mixed;
- `startsAt`/`endsAt`, `allDay` for a date with no time, `arrivalEndsAt` for an arrival window, and the
  record's own `timezone`;
- `status` and `statusLabel` in words; `resources` (cleaners with accepted/offered, members);
- `customerId`, `propertyId`, `agent`, `problems`, `href`, and the record's `version`.

Each source is read through a company-scoped index with a limit. When a source reaches its limit the
response says which and how many were shown; nothing is cut silently.

Access is applied before anything is returned. Layers by role are in `LAYER_ROLES`. Pay, access
instructions, private notes, applicant details beyond a name, cleaner documents and restricted quality
cases are never returned to Calendar.

## Phases

1. Audit and architecture (this document).
2. Route, sidebar, unified read, read-only Week, Day, Month, Agenda and Team views, filters, URL state.
3. Event panels and creation: business events, members' time, training, inspections; creating
   bookings through Sales, interviews through Recruiter, walkthroughs through Sales.
4. Rescheduling with preview (people, conflicts, buffer, customer commitments, notices), drag and resize
   with keyboard and form equivalents, recurrence scopes, the `servicePlans` daylight-saving fix.
5. Needs attention, Ask Selestial with the range as context, notifications and audit, Google mirroring
   of business events, the sync gaps above.
6. Accessibility, responsive polish, migrations and verification.

## Status

**Phase 2 (built).** `/app/calendar` with Week (default on a desk), Day, Month, Agenda (default on a
phone) and Team views; layers and filters (cleaner or crew, responsible person, client, status, agent)
in the address, the view and layers remembered per person and company; Needs attention as a rail beside
the calendar on a wide screen and a line that opens on a narrow one. Visits and tasks open in the shared
record panel; other items open a read-only panel that links to their own page. Read: `calendar.range`.
Team reuses Dispatch › Schedule's lanes. Create offers what exists today: a cleaning booking through
Sales, one visit, and an interview through Recruiter.

**Phase 3 (built).** Calendar's own records, `calendarEvents` (meeting, appointment, unavailable,
training, inspection) and `memberHours`, in `convex/lib/calendar/schema.ts`, written only through
`convex/calendarEvents.ts` (Owner and Manager):

- `preview` shows what saving would run into, from `convex/lib/calendar/rules.ts`: a cleaner's visits,
  offers, time off, unavailable days and other events are hard conflicts; a member's own unavailable time
  is a hard conflict for them alone; their other events, interviews, walkthroughs, working hours and the
  connected calendar's busy time are warnings. A private appointment never blocks a cleaner. Travel is not
  looked up, and the form says so.
- `create` and `update` run the same check again inside the save. A hard conflict is refused unless the
  person gives a reason, which is kept on the event with their name. `update` and `cancel` take the
  revision the person was looking at. Cancelling keeps the record and the reason; nothing is deleted.
- Training links new hires' open onboarding. `recordAttendance` counts toward onboarding only when the
  person names the requirement, and then records it through Recruiter's own `recordRequirement`.
- Inspections are by an Owner, a Manager or a cleaner who leads a permanent crew, at the property of a
  visit or quality case. A restricted case is the Owner's alone. `recordInspection` keeps the inspector's
  words; it is not a quality decision.
- A private event shows as "Busy" to anyone not on it who did not make it.
- Every change is in the event log (`calendar_event.*`), with the old and new times; Sales' walkthrough
  time changes are now logged too (`assessment.scheduled`).

Panels: Calendar's events show details, attendance, the inspection result, overrides and changes, with
Edit or move and Cancel. Interviews can be moved or their time cancelled through Recruiter's
`interviews.schedule` and `interviews.cancelTime`; walkthroughs moved through `assessments.schedule`.
Create offers a cleaning booking, one visit, an estimate or walkthrough (a Sales proposal), an inspection,
an interview for an applicant Recruiter is waiting to interview, a training session, unavailable time, a
business event, an appointment, a dated task and working hours.

**Phase 4 (built).** Moving things from Calendar.

- Week and Day: an Owner or Manager drags a visit that has not started, or one of Calendar's own events,
  to another time or day, or drags its bottom edge to change its length, in 15-minute steps. With the
  keyboard, Alt with the arrows does the same. Dragging saves nothing: it opens the move.
- A visit's move (`convex/calendarMoves.ts`) is Dispatch's own `planMove`/`commitMove`, with the company's
  area and hours, what the client was promised (arrival window, finish-by time, the time they were told),
  each cleaner and what happens to them, the client notice, the travel caveat and the plan the visit
  belongs to, all shown first. The day, time and length can be typed in the same dialog.
- Notices: a cleaner asked again always gets the new offer (it is how they accept). A cleaner whose offer
  is withdrawn or whose place reopens is texted unless the person turns it off and tells them
  themselves; `commitMove` takes the skipped ones and records how many. The client notice goes through
  the client-message path (`convex/lib/calendar/customerNotice.ts`): the client's own phone, else
  email, under the sending policy (permission, quiet hours, a ready sender), once per move. The move is
  saved first; a notice that cannot go is reported separately and recorded
  (`job.move_notice_not_sent`), never undoing the move.
- Recurring visits: "this visit only" is the move above. "This and following" and "every upcoming visit"
  go through the plan's own change: `servicePlans.affected` then `changeSeries` (Clients' plans), or
  `plans.changePreview` then `changeFuture` (Sales' plans), with the visits they replace listed first.
  From Calendar the series can change its time of day, not its weekday (`changeSeries` restarts the series
  on the day of the change); a weekday change is made on the plan itself. Completed visits and their
  prices are untouched.
- Calendar's own events move through their edit form, opened at the new time, with the same conflict
  check (`calendarEvents.update`).
- Concurrency: a visit's move is refused if the visit changed since the preview (Dispatch's version); a
  plan change is refused if the plan or its booked visits changed (its revision and the shown visits); an
  event's change is refused on a stale revision.

Team view is read-only: reassigning a cleaner stays in the visit's record panel (Dispatch's offers).

**Phase 5 (built).** Agents, notices and the connected calendar.

- Google Calendar: Calendar's own events are mirrored through the same mapping (`googleCalendarLinks`
  accepts `calendarEvents`); a private one is written as "Busy" with nothing else. An edit made in Google
  is flagged as for visits, in the queue of the work it belongs to (training to Recruiter, inspections to
  Quality, the rest to Dispatch). Selestial's own events are taken out of busy blocks on the calendar it
  writes to.
- Sync gaps closed: an event is removed from Google when its record is gone or cancelled, when an
  interview's time was cancelled (it goes back to waiting for a time), and when a visit or event moves
  past the 60-day horizon; past ones stay as history (`isStale`). A change made in Calendar, a visit moved
  from Calendar and an interview booked or cancelled ask for a sync at once (`syncCalendarSoon`, one per
  minute) instead of waiting for the sweep. Without a working connection nothing waits on Google.
- Needs attention: each item has its action. A visit short of crew opens the visit to find a cleaner; an
  event changed in Google can have Selestial's time put back (`googleCalendar.keepSelestial`) or Google's
  time used, through the move with its preview; an inspection or training without its result opens it
  to record it. Also listed: applicants waiting for an interview time (book one), approved corrections
  with no visit yet (Quality › Corrections), and Google changes outside the dates shown.
- Notices: the members on a Calendar event are told when someone else puts them on it, moves it or
  cancels it (`calendar_event`, under "What your agents and team did"), once per change, never the person
  who made it and nobody else.
- Ask Selestial: the toolbar opens Company Chat, and the page tells it the view, the dates and the time
  zone (`useDescribeChatPage`), never record contents. Chat answers from `calendar_schedule` (the same read
  as the page, with the asker's role; only what needs attention, or only visits not fully staffed) and
  `calendar_find_time` (Owner and Manager: free times for named people from Calendar's own conflict
  rules; an ambiguous name is asked about). Both read only; changes are made in Calendar, where the move
  is previewed. No separate calendar agent: these are Dispatch's tools, and every result names its records.

## Phase 6: accessibility and responsive pass

Checked with axe-core (WCAG 2.2 A and AA plus best practice) on the full Calendar screen with fixture
data: every view in light and dark, at 1440 px and 390 px, with filters open, the Create menu, each
create form, the item panel and the move dialog (as an Owner and as Office). It reports no violations
after these fixes:

- **Contrast (1.4.3).** Secondary words on the layers' tints and on muted grounds were 2.6 to 4.5:1.
  They now use `QUIET` (`text-strong/70`, `look.tsx`). Projected and cancelled blocks are no longer
  faded with opacity; a projected visit is a dashed, unfilled outline, a cancelled one is struck
  through on no fill. Inactive view tabs and the shared Select placeholder are stronger too.
- **Target size (2.5.8).** Month view's day numbers, entries and "more" links are at least 24 px tall.
- **Headings.** Agenda's day headings are `h2` under the page's `h1`.
- **Keyboard.** The view tabs are one Tab stop with the arrows, Home and End, and the view is their
  tab panel. The Create menu puts focus on its first entry when opened (Enter or the down arrow), moves
  with the arrows, and Escape returns to Create. A form opened from it returns focus to Create when it
  closes (`Modal`'s `returnFocus`). Opening a day from Month view puts focus on the day view. The item
  panel and the move dialog take focus and give it back to the item. Moves have Alt+arrow keys, as
  before.
- **Phone width.** No view or dialog makes the page scroll sideways. Dialogs become full-width sheets.
  Week and Month scroll sideways inside their own frame, and Agenda stays the narrow default.
- **A label bug found on the way.** A week within one month read "Nov 22 – 2026 (day: 28)" in browsers:
  a day and a year without a month have no pattern of their own. It is built from parts now and tested.

Not covered by automation: a screen reader by ear. The labels it would read (each block's full
sentence, the live range label, the dialogs' titles) are in place.

## Google calendars and the whole window (December 30, 2026)

The Owner asked for a bigger Calendar, for what is already in Google to appear on it, and for more than one Google calendar.

- **Events from Google.** Under Settings › Integrations › Google Calendar the Owner turns on as many calendars as they like (up to
  20) with "Show on Calendar" (`googleResources` kind `calendar_show`). A newly connected account's main calendar is on from the
  start, which the confirmation says before anything is connected; an account connected earlier shows nothing until the Owner
  chooses. This supersedes finding 6 above for calendars that are shown: the `calendar.events` scope already allowed it, so
  nobody is asked for a new permission. A calendar chosen only for busy times still says "Busy" and nothing else.
- **What is kept** (`googleEvents`): title, place, times and the link to the event, for the last month and the next three. Never
  a description, a guest or an attachment: they are not asked for. An event marked private in Google is kept as "Busy" with its
  times. Selestial's own events, declined invitations and working locations are left out. The copy is replaced on each read,
  and deleted when the calendar is turned off or Google is disconnected.
- **Who sees them**: Owners and Managers, as the External layer always was. Company Chat's calendar tools do not ask for this
  layer, so no model is given them.
- **To look at only.** They are changed in Google. They block nobody and warn about nothing by themselves: "Avoid its busy
  times" is the separate choice that scheduling reads, and a calendar with both is drawn once, as its events.
- **One Google account.** All of the calendars that account can open can be shown, including ones shared with it. A second
  Google account at the same time is not supported.
- **The page** fills the window, each view scrolls in its own frame, and Week opens near now. Expand (F) hides the sidebar and
  the header until Escape. Needs attention takes a column only while something needs a person.
- **Search** left the sidebar. It is the button in the header, and Cmd/Ctrl+K.

## Decided after the first build

- Office can reschedule (November 23, 2026). Calendar's visit move (`calendarMoves`) is open to every
  role, as Dispatch's `jobs.reschedule` already was; series changes and Calendar's own events are not.
