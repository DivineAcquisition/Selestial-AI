# Cleaners: pages that answer one question first

Built December 26, 2026, from the owner's choice of sketches. The rule for each page: **the top answers one question, and
everything else is one press away.** Nothing the pages did before was removed; this lists where each part went.

## The directory (`/app/cleaners`)

| Question | Answer |
| --- | --- |
| Who can work? | The headline ("6 can work.") counts people who are active with every requirement met, as before. |

Three ways to look at the same people, kept in the address (`?view=`):

- **People** (the default): "Who's free" for a day and two times, then three shelves. *Ready*: a face, a name and what is
  next. *Almost*: how far along they are, the one thing missing, and one button (Review when something they sent waits
  for a person, Remind when it is theirs to do, otherwise Open). Paused and suspended people are one folded line; former
  cleaners stay behind "Show them".
- **Week** (`?view=week`): people by seven days. Each square says working (with the hours), asked, free, away, a clash, or no
  hours given. The headline counts who is free on the chosen day **and** can be offered work; someone with free hours who
  isn't ready is shown faded and never counted. On a phone it is one day at a time. Under it, Dispatch names who else
  is free when two visits clash; a person opens the visit and decides.
- **Table** (`?view=table`): areas, skills, crews and engagement, as it was.

What needs a person is one line that opens into the whole list with its evidence. The four counts are the first row of
Filters. On a narrow window a person opens on their own page, not under the list.

`workforce.week` answers the board: active people only, seven local days, no pay and no client name except in the words of
a clash. `lib/cleaners/week.ts` decides each day and is tested on its own.

## One cleaner (`/app/cleaners/<id>`)

The top says whether they can work. Under it is the first thing to fix, then a door to each part, saying what it holds:

| Door | What is behind it |
| --- | --- |
| Schedule | Weekly hours, time away, offers and visits (was Availability & Jobs) |
| Paperwork | Readiness, guided steps, reminders, portal access and every requirement (was Onboarding & Documents) |
| Skills and gear | Skills, claims to confirm, equipment, crews |
| Pay | The Owner only |
| How it's going | Owners and Managers only: performance and coaching |
| History | Activity |
| All details | Opens in place: contact, areas, quality, the subcontractor company, who handles what, and the changes a manager can make |

Each part keeps its address, so old links still open it. Requests waiting for an authorized person show on every part.

## Onboarding (`/app/cleaners/onboarding`)

The headline counts who waits on the office: something to check, something to record, or making someone active. One line
per person: a stop for each of their steps (gold ones wait on the office), and one button. What each open step holds up,
and anything else the office owes them, opens on the line. `onboardingQueue.queue` now returns `steps`, read from the same
journey as the cleaner's own page. Setup is unchanged.

## Checking it

`node tests/visual/app.mjs <dir> cleaners cleaners-week cleaners-free cleaners-open cleaners-onboarding cleaner-profile
cleaner-paperwork cleaner-schedule` draws every page in both themes. `src/components/app/cleaners/pages.test.tsx` holds the
answers, the doors each role gets, and that nobody is called ready who isn't.
