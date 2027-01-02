# Buildings: crews, shifts and coverage

Phase 3. For offices and commercial sites on Operate and Expand (`commercial_facilities`). A building is an ordinary property.
Its own pages and Buildings (docs/commercial/04-pages.md) read the same visits, assignments and tasks as every other screen.

## What was there, and what connects it

| Area | Already there | Missing connection | What was done |
| --- | --- | --- | --- |
| Building facts | Address, access instructions, parking, notes, hours the client allows | Who to call, storage, equipment, safety, closures, floor plans | `facilities`, one record for each property. Codes stay in access instructions; a note that looks like one is refused |
| Regular crew | Permanent crews; a preferred cleaner on a plan | Dispatch didn't know who works where, and a plan's preferred cleaner never reached its visits | A team for the building, or for one schedule. Regulars are asked first, then backups. Plans now pass on their preferred cleaner |
| Overnight shifts | Visits could cross midnight | A cleaner's hours couldn't, so nobody could ever be offered one | Two days' hours that meet at midnight count as one stretch. Office and cleaner forms take "9 PM to 6 AM" |
| Split shifts | Two visits in a day | The time kept between jobs blocked a second shift in the same building | No gap is needed between two shifts at one office or commercial site. Homes keep it |
| Skills | Checked when offered | Not checked again when accepted | Checked both times, with the building's own skills added |
| Callouts | A cleaner or the office opens the place; Dispatch covers it | Nothing on the building's page | The same action, on the shift. Later shifts and the crew don't change |
| Short shifts | A task for each visit | Nobody was told by building | One warning, to the building's supervisor and the Owner, some hours before (4 unless changed) |
| Long weeks | Recorded time and bookings | No total | A warning past a weekly mark (40 hours unless the Owner changes it; 0 is off) |

## Rules

- **An offer is not cover.** Offered, accepted, clocked in, reported done and reviewed are separate facts on every shift.
- **A crew is a preference.** Readiness, skills, area, hours, time off, other work and pay are checked as for anyone.
- **Changing the crew moves nobody.** Shifts already offered or accepted stay as they are.
- **Closed days:** recurring visits aren't booked on them. Each becomes a task to move or skip, and any monthly or quarterly work due
  that day stays owed. A visit already booked is marked, never cancelled.
- **Outside the client's hours** is shown, never blocked.
- **Clocks:** a contract that starts from now on runs on its building's time zone, if the property has one. Texts and the cleaner's
  page use that clock and name it when it differs from the company's. Running plans keep the clock they have.
- **A week** is Sunday to Saturday on the company's clock: recorded time for shifts that are clocked out, booked time for the rest.
  It is a planning number, not payroll and not a finding about overtime.
- **The warning** is sent once. It is sent again only if the shift was covered and then lost someone, or was moved.
- **Location** is taken only at check-in and check-out, as before. Nothing is tracked in between.

## Who can do what

| | Owner | Manager | Office | Crew on the shift |
| --- | --- | --- | --- | --- |
| See the building, its crew and shifts | Yes | Yes | Yes | Entry rules, storage, equipment, safety |
| Change the crew, facts, closures, floor plans | Yes | Yes | No | No |
| Record a callout, offer a place | Yes | Yes | No on this page | Their own, from their link |
| See a cleaner's pay | Yes | No | No | Their own |

A supervisor is a person in the company who answers for the building and gets its warnings. The Supervisor role and limits by branch are
phase 6.

## Release and rollback

- Live for Operate and Expand when merged, and in the plan comparison.
- New tables `facilities` and `facilityAlerts`; new optional field `dispatchPolicy.weeklyHoursMark`; new index on `recurringPlans`. No
  existing record is rewritten.
- To withdraw it: `built: false` on `commercial_facilities` in `lib/billing/catalog.ts`. The page sections, changes and warnings stop. Crews
  already saved still rank first in Dispatch; clear them on the building to stop that.
- These apply to every company, not only commercial ones: overnight hours, the skill check on acceptance, a plan's preferred cleaner, the
  weekly mark, and closing Dispatch's proposal for someone a person already asked.

## Limits

- The list shows up to 150 buildings. A shift shows as reviewed when Quality approved it or a person closed the crew's report;
  site inspections come in phase 4.
- Warnings are checked every 15 minutes.
- Floor plans are for the office. The crew doesn't see them.
- The pages were redrawn after this phase: [04-pages.md](04-pages.md). The pictures in `screens/` show them as phase 3 first built them.
