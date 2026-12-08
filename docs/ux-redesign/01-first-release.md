# UX redesign: first release (onboarding, Home, Recruiter)

Decided with the owner on December 7, 2026: **Home leads with what needs the owner.**

## What changed, and why

**Onboarding (`/app/setup`)**
- Setup offers only the first outcomes the verified plan can produce (`lib/setup/path.ts` `outcomesFor`,
  `setup.state.scope`). Recruiter-only companies get hiring chosen for them, with one sentence saying why.
  They are no longer offered Sales, Dispatch or pricing as a first result that would only say "Choose a plan".
  The backend enforces this in `setup.save` and `setup.build`. A Sales priority saved before the plan was
  known is not built.
- Additional priorities outside the plan stay allowed on purpose. They wait as "not in your plan" and can
  be started after an upgrade (`recruiterUpgrade.test.ts`).
- The result screen ends with **Your plan from here**. It is read from the stored states of the work setup
  started (`lib/setup/build.ts` `planSummary`), plus the batch's own credit ceiling and allowance words:
  - working now;
  - ready for your review;
  - needs a connection or an answer, each with its own next step;
  - stopped;
  - credits;
  - what stays with you.

  A blocked item stops nothing else. Nothing grants sending authority, publishes, or turns on a paid feature.

**Home (`/app`)**
- The order is Needs you, In progress, Recent activity, Up next, This week.
- The decision count appears once, in Needs you, plus the header pill. The duplicate decisions tile and the
  "Payments due — Not set up yet" placeholder are gone.
- Agents that are not built are not listed as work. This week shows only measured numbers, or says that
  nothing can be measured yet, and links to Reports.
- Recruiter-only companies see their own department, with no schedule, coverage or revenue.
- Links whose destination does not resolve are no longer drawn, instead of silently pointing back to Home.
- The pulsing "Every action, as it happens" mark was removed: it suggested work even when none was running.

**Recruiter overview**
- The page is laid out around the four questions: **Needs you** (to decide or do, ready to send),
  **Working on** (scheduled follow-ups, staffing requests), **Completed** (last 7 days), and **Ask Recruiter**.
- **Find an applicant** and the pipeline counts sit at the top, so records are never below the work.
  Applicants now accepts `?q=` (search) and `?who=` (who acts next), so these links open a filtered list.
- **Ask Recruiter** offers only requests that work today:
  - two structured views (waiting on me; at the interview step);
  - a chat question about one applicant, using `find_records` and `inspect_application`, put in the
    composer for the person to send;
  - application questions, which go to Recruiter's setup chat.

**Applicant panel on the board (R2)**
- From a content width of 56rem (`@4xl`, the list view's own breakpoint), an opened applicant sits beside the
  board instead of below it. The board keeps its sideways scroll in its own column. The panel stays in view
  while the page scrolls, and scrolls inside itself.
- The Documents tab, which needs the full width, still opens below the board, matching the list view.
  Narrow screens are unchanged.
- Checked rendered at 1280, 1000 (about a desktop with the sidebar) and 390 px: no sideways scroll.

**Shared empty state and status pill (S1)**
- `EmptyState` (`agentic/empty.tsx`) says what is empty and, when there is one, the next step. `inline`
  is for a list inside a panel that already has its own frame.
- `StatusPill` (`agentic/status.tsx`) shows one status on the design system's badge, with an icon and words
  for every tone. `working` spins only for work running now, and reduced motion stops it.
- `RunBadge`, setup's build badge and Recruiter's finding badge are now `StatusPill`. Before, the build
  badge showed most states by colour alone.
- Home's no-decisions and week states, the activity feed, the setup result, and Recruiter's overview empties
  now use `EmptyState`.

## Signed-in verification (December 7, 2026)

**How it ran**
- `tests/backend/redesign-journeys.mjs` ran with real Clerk development tokens (`first-opossum-325`; the
  script refuses any other instance) against a local Convex backend running this branch. No provider keys
  were set, so nothing was sent.
- The existing 13 journeys (`tests/backend/journeys.mjs`) were run on the same backend and also passed.
- Test people were removed afterwards.

**What passed (9 journeys)**

| Journey from the brief | Result |
|---|---|
| A full-platform user starts with recruiting | Only hiring questions are asked; progress saves per step; an older tab is refused |
| An existing user keeps their progress | Save and exit opens the workspace; step, answers and confirmed facts are kept |
| Missing integrations produce clear next steps | The missing hiring inbox is named in the closing plan with "Connect one"; the rest of the build still ran |
| Finishing setup grants nothing | Every agent permission is identical before and after Build |
| Home's work opens real records | Every decision and in-progress line carries a record to open |
| The owner finds an applicant and their next step | The added applicant is listed, with a stage and next action |
| Human approval stays enforced | An offer is refused until a person has reviewed the applicant and it awaits a decision |
| A restricted user is refused | Office can't save setup or add applicants; a Manager can't build; Office can't read the applicant brief that a Manager can |

**Found and fixed while writing them**
- The closing plan said nothing about a missing hiring inbox. Setup leaves the inbox work out of the build
  when no inbox exists, so the owner was never told.
- `missingConnections` (`lib/setup/build.ts`) now names it, with the step to connect or reconnect.

**Not run signed in**
- **A Recruiter-only new user.** The plan is written only from the billing provider's record, which a
  throwaway backend has no key for. Adding a way around that would be a backdoor in production code. The
  rule is proved in `convex/setup.test.ts` instead.
- **Document-processing failure and recovery, and a chat action's result.** These are covered by the
  existing convex-test suites, not by new signed-in journeys.

**In CI**
- The step was added to "Backend journeys", but that job has never run here: the `CLERK_SECRET_KEY`
  Actions secret (the development instance's key) is not set, so it passes after printing a warning.
- Until the secret is added, a green "Backend journeys" check means nothing ran.

## Reused, not rebuilt
- Activation and the configuration workers, unchanged.
- Approvals: `overview.decisions` and `approvals.decide`.
- `recruiterFindings`, `applications.list`, and the chat store's `ask`.
- The shared `Panel`, `PipelineFlow`, `DecisionCard`, `TeamAtWork` and `ActivityFeed`.

No new tables, libraries or design tokens were added.

**Applicants toolbar and search across views (R1, R4)**
- One "Add applicants" menu replaces three header buttons: add one by hand, import from a file, send the application link. Staff without hiring rights see none of it, as before.
- One toolbar row: the views (Everyone, Needs a decision, Offers, Onboarding), then search, then List or Board.
- Search ("by name or role") now stays when you switch views and filters Needs a decision, Offers and Onboarding too, with "Nobody matches" text that differs from the truly empty state.

**Recruiter-plan owners who sign up normally (O2)**
- No route change needed: setup already offers only hiring on a Recruiter-only plan, and context questions follow the chosen outcome, so pricing, booking and dispatch questions are not asked. The `/app/recruiter-start` path still works.

**Essentials shows what is known (O5)**
- The company name, the time zone given when the company was created, and a confirmed location now show as confirmed rows with "Change", not as fields to fill again.
- A field opens only when the value is missing or not usable: no time zone, a time zone the list doesn't know, or a location only found on the website (still unconfirmed).
- "Which areas do you serve?" stays a separate, optional Sales/Booking question: it describes the service area, which is not the same as where the company is based.

**Signed-in browser check (`tests/e2e/redesign-screens.mjs`)**
- A real browser, the development sign-in service and a local test backend; made-up applicants only. Nine checks, passing three runs in a row:
  - sign in and create a company with a time zone;
  - setup essentials shows the name and time zone to confirm (no second picker), asks the unconfirmed location, and "Change" opens the picker;
  - Home lists Needs you, then In progress, then Recent activity, with no page error;
  - Recruiter overview shows Needs you, Working on and Completed;
  - Applicants: the Add menu holds all three ways to add, and "Add one by hand" opens its form;
  - search narrows the list and survives switching views;
  - on the board, the applicant opens beside it with its record fully loaded;
  - on a 390 px phone, no sideways scroll.
- Found and fixed while running it:
  - Recent activity listed every setup autosave as its own "made a change" line (11 in a row for a new company). Runs of the same line are now one line with a count.
  - The list's three filters stacked full width on a wide screen; they now sit in one row.
- Run it with the app and backend up: `NODE_USE_ENV_PROXY=1 CLERK_SECRET_KEY=... node tests/e2e/redesign-screens.mjs [shots]` (`PW_CHROMIUM` names a browser if Playwright's own is missing). It is not in CI: like the other signed-in browser scripts, it needs a running app and the sign-in secret.

**Needs you above the getting-started cards**
- Home now reads: greeting, any urgent issue cards, Needs you, then setup's leftovers (moving from another system, "Your workspace isn't built yet", Getting started guides), then In progress. A new owner sees the decision area right after the greeting; the build-my-workspace card is still the next card down. Checked in the unit test and in the signed-in browser run.

**Sidebar on a Recruiter-only plan (N1)**
- The agent tabs start on Team, where Recruiter is, instead of Operations. Picking another tab, or opening another department's page, is remembered as before and wins from then on.
- The other built agents read "View only · needs Operate" instead of looking like working agents. They stay links: the plan still lets their records be viewed and exported, and the page banner says how to upgrade.
- Covered by unit tests on the sidebar state. Not seen in a browser: a Recruiter-only plan is written only from the billing provider, which the local test backend does not have.

**Settings audit (G1, G2)**
- Swept all 21 settings pages signed in at 1440 px and 390 px (`tests/e2e/settings-sweep.mjs`): every one has its heading, no sideways scroll, nothing left loading. Old addresses (AI, Recruiting, Services, Dispatch, Connections) redirect to where those settings live now, as designed.
- Fixed: the overview's Company profile line asked again for the name and time zone; it now names only the service area and booking hours.
- Fixed: the sign-in confirmation ran on every full page load and, after 30 in an hour, failed on every page. It now runs once per tab until the session or factors change. The sweep went from 13 page loads with errors to none.
- The menu, search, phone sheet and role filtering needed no change.

**Chat can list applicants by stage**
- New read-only Company Chat tool `list_applicants` (`convex/lib/chat/applicantListTools.ts`): applicants in one stage, or those waiting on a person, with role, stage, next step and who acts next, in the Applicants page's own words, plus counts per stage. It links to Applicants.
- It keeps to the same access as the page: refused to a member whose areas leave out Recruiting, and closed when the plan does not include Recruiter. It returns names, roles and stages only, never applicants' messages or answers.
- Recruiter's overview gains "Ask where everyone is in the pipeline", which prefills the chat and sends nothing.
- Tests: `convex/applicantListTool.test.ts`.
- Fixed while adding it: `find_records` (applicants by name) and `inspect_application` did not check the member's areas, so an Office member limited to Operations could read applicants through chat. Both now refuse in the same words as the pages. Then closed for every Recruiter chat tool: each tool now has an access area (Recruiter's default to Recruiting), checked in one place beside the role check, both when the model calls a tool and when a person approves one. A tool outside the member's areas is no longer offered to the model at all. Onboarding reminders go to cleaners, so they count as Operations. Finance's chat tools are Owner-only, and Owners are never limited by areas.

## The other agents follow Recruiter's order
- Sales, Dispatch, Quality, Retention and Care now put **Needs you** ahead of their count tiles. Dispatch's
  "Waiting on a decision", Quality's "Needs attention" and Care's "Waiting on you" are all called "Needs you",
  as on Home and Recruiter. Setup blockers (Sales' "Before Sales can do all of its work", Quality's connection
  problems, Care's unread warning) stay above it, because nothing else works until they are fixed.
- All five have an **Ask Selestial** button in the header. Each one pre-fills a
  question that agent's own chat tools can answer: `list_sales_opportunities`, the schedule and free-cleaner
  tools, `list_quality_cases`, `list_retention_cases`, and for Care a new read-only `list_care_requests` (`convex/lib/chat/careTools.ts`): open client requests in the Requests page's words, optionally only those waiting on a person. Nothing is sent until the person sends it.
- Checked signed in (`tests/e2e/redesign-screens.mjs`, 14 checks pass): on each of the five overviews, Needs
  you comes before the counts, Ask appears only where a tool backs it, and the page logs no errors.

- Not a defect: in the full-page screenshots the floating "Your team" bar appears over a panel part-way down the page. That is where a fixed element lands in a full-page capture. On screen it sits in the corner, and every page keeps room under its last row for it.

## Not done yet (honest gaps)
- **Missing in chat:** bulk reminders for unfinished applications. Chat can now list applicants by stage
  (below), but it does not send anything in bulk; reminders stay Recruiter's, on its own schedule.
- **Shared components:** the local `Empty` copies in Sales, Quality, Retention, Care, Marketing, Services,
  Agreements and Clients now render the shared `EmptyState`. Finance and Migration keep theirs (they carry an
  icon), and the local status pills are not moved yet.
- **Not measured:** no usability before/after was measured with owners. Task counts:
  - a Recruiter-only owner's first step goes from 6 choices to 0;
  - the Home decisions are the first section instead of the third.

## Patterns to apply to other agents next
1. Overview in four parts: Needs you, Working on, Completed, Ask. Each card opens its record.
2. A way to find records at the top of every agent page.
3. "Ask" lists only requests the agent's tools can finish. Everything else becomes a link to a structured view.

The rollout of these patterns to the other screens is recorded in `02-rollout.md`.
