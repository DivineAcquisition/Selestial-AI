# UX redesign: onboarding, Home, Recruiter — audit (Phase 1)

Read with `docs/ux-simplification/README.md`, which records the Playbook work already done. This pass
builds on its shared components (`src/components/app/agentic`) rather than adding a second set.

All findings come from reading the code on December 7, 2026. Nothing below was measured in a browser yet.

## Findings

| # | Problem | Task affected | Proposed improvement | Dependency |
|---|---|---|---|---|
| O1 | Setup's first step offers all six outcomes whatever the plan (`setup/steps.tsx:74`). A Recruiter-plan owner can pick Sales and get an "unavailable / Choose a plan" first result. | Recruiter-only onboarding | Filter outcomes by `billing.planScope`; Recruiter-only skips the outcome step and starts on hiring. | Plan scope is already queryable |
| O2 | Recruiter-only routing depends on arriving at `/app/recruiter-start`, not on the plan (`gate.tsx:280`). A Recruiter-plan company that signs up normally is asked pricing, booking and dispatch questions. | Recruiter-only onboarding | Route by plan as well as by entry URL. Keep the URL path working. | `planScope` in the gate |
| O3 | ~~Founding priority is asked again.~~ Not a defect: `founding.ts:213` already carries it into setup. | — | No change. | — |
| O4 | `setup.build` leaves setup `in_progress`, so an owner who builds and closes the tab returns to setup. | Resume | Left as is: they return to their result, with "Open workspace" one press away. Changing the gate rule was not worth the risk. | — |
| O5 | Name and time zone asked at creation and shown again in Essentials; three overlapping location fields. | Repeated asks | Show known values as a confirmed summary card with "Change"; ask location once. | None |
| O6 | No closing plan that separates "will start", "prepared for review", "needs a connection", allowance, "stays with you". | Trust at the end of onboarding | Plan card built from the activation plan's own task states and authority text. | `activation.current` already has it |
| H1 | Home gives four equal tiles before decisions; "Needs your decision" is the third section. | Find the next decision | Order: Needs you → In progress → Completed → Up next; metrics move below or to Reports. | Existing queries |
| H2 | "Payments due" tile is hard-coded to "Not set up yet"; week cards don't link. | Honest states | Remove placeholders from Home; keep Reports link. | None |
| H3 | Decision count shown four times. | Noise | Once, in the Needs you heading (plus the header pill). | None |
| H4 | `linkTo(...) ?? "/app"` silently sends a broken link back to Home. | Cards open real output | Render no link when the target does not resolve. | None |
| H5 | No first-run state for an empty account beyond the checklist slot; full-platform sections (schedule, coverage) render zeros for Recruiter-only companies. | Empty accounts, plan fit | Sections render only for enabled agents and data; empty account shows one next step. | `planScope` |
| R1 | Applicants are buried under header actions, four view pills, an import panel, a layout toggle and the pipeline. | Locate an applicant | One compact toolbar; add/import collapsed into one "Add applicants" menu. | None |
| R2 | No linkable applicant view; the panel only works inside the list and opens below the board. | Deep links, Home cards | Keep the panel, make `?open=` work from every view, and open it beside the board on wide screens. | None |
| R3 | Recruiter Overview does not answer "working on / completed / needs you / ask next" in one place. | Agent visibility | Reference agent overview built on the shared work sections. | Existing queries |
| R4 | Decisions / Offers / Onboarding views drop search and filters. | Locate an applicant | Keep search across views. | None |
| R5 | ~~Attachments always say "not verified".~~ Deliberate: reading a file is not a person verifying it. The read state is shown beside it. | — | No change. | — |
| N1 | On a Recruiter-only plan the sidebar opens on Operations and lists Sales, Dispatch, Quality and the rest like any working agent; nothing says their records are view-only until the page banner. | Find Recruiter; plan fit | Start on Team until the person picks a tab or opens another department's page; mark the other built agents "View only · needs Operate". They stay reachable, since their records can still be viewed and exported. | `planScope` |
| N2 | "Search · Not built yet" sits in the top list. | Honest states | Left as is: it is labelled honestly, is not a link, and removing it would hide a planned place people ask about. | — |
| G1 | Settings overview says "Add your company name, time zone, service area and booking hours" when the name and time zone were given at sign-up; only areas and hours are missing. | Honest states | Name only what is missing. | None |
| G2 | Each full page load (a reload, a new tab, a link opened fresh) confirmed the sign-in factors again. Past 30 in an hour the record refuses, so every page logs an error, and a second factor confirmed just then would not be recorded. | Reliability, two-step sign-in | Keep the last confirmation for the tab; a reload confirms only when the factors or the session changed. | None |
| S1 | About 10 local `Empty` components and 7 local status pills. | Consistency | One `EmptyState` and one `WorkStatus` in `agentic`; migrate only the scoped surfaces. | None |
| S2 | `chatRuns` has no public execution-history query. | Chat execution visibility | Out of scope for the first release; chat already persists step state per message. | — |

## Capabilities that exist and are kept
Hiring decisions enforced in the backend (`hiringOffers.ts`, `lib/recruiter/approvals.ts`); document
reading failures stored with a note and a retry flag; recruiting-only mailbox triage; chat tool steps
with stored state and inline approvals; activation never grants sending authority (`setup.ts:276`).

## Missing, and not faked in the UI
No bulk applicant actions, no notes or ratings, no server-side paging of applicants, no execution-history
query for chat runs. None of these gets a button in this pass.
