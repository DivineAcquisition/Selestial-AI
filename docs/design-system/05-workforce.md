# The AI team in the workspace (December 24)

How the operator app shows which agent is responsible, what truly happened, and what to do next. It sits on
[Violet Glass](04-violet-glass.md) and changes no query's permissions, no business rule and no public page.

## What a screen may say

- An agent's hue says who it is. Its state is always a word with an icon beside it, never the hue.
- Approved is not done. A decision's result follows the server's own answer (`carriedOut` in `convex/approvals.ts`):
  done, authorized and still to happen, or approved and not carried out.
- An offer is not an acceptance. Staffing says places needed, accepted, offered and still open, separately.
- Nothing decides from search. It opens the page or the record.

## Routes, data and coverage

"Rendered" is the browser harness (`tests/visual`) in both themes and several widths. "Driven" means a browser test does
what a person does there. Neither is the real app with a signed-in company: see Gaps.

| Where | Real source | Rendered | Driven |
|---|---|---|---|
| Home: decisions and what came of them (`decision-result.tsx`) | `approvals.decide`, `overview.*` | yes | `workforce.mjs`, unit |
| Agent home header (`agent-profile.tsx`) | `overview.team`, `overview.decisions`, `agentOutcomes.recent` (Owners and Managers) | yes | unit |
| Run timeline (`agent-runtime/runs.tsx`) | `agentRuntime.run`, `runs` | yes | `app.mjs live`, unit |
| Search and go to (`command-palette.tsx`, `lib/app/palette.ts`) | navigation access, `clients.find` | yes | `workforce.mjs`, unit |
| Dispatch board and schedule (`dispatch/shared.tsx`) | `dispatchViews.board`, `dispatchViews.schedule` | yes | unit |
| Performance (`performance/split-bar.tsx`, `parts.ts`) | `performance.*` | yes | `performance-checks`, unit |
| Client and cleaner pages (`record-header.tsx`) | `clients.profile`, `clients.summary`, `cleanerProfile.profile` | yes | no |
| Workflow canvas (`studio/canvas.tsx`) | `workflowStudio.*` | yes | `tests/interaction` studio |
| Booking designer toolbar (`booking/builder.tsx`) | `bookingExperiences.get` | yes | no |
| Inbox, Calendar, Recruiter, Integrations, Settings, Plan & usage | unchanged | yes | `inbox-checks`, `tests/interaction` |

## Pieces

| Piece | Use it for |
|---|---|
| `AgentAvatar` (`agent.tsx`) | An agent's face. `xs`/`sm` is flat, `md`/`lg` has a rim, `xl` is the glass portrait. |
| `STATE` | An agent's state in words |
| `AgentProfileHeader`, `AgentFacts` | The top of an agent's home. Its Overview, Activity, Performance and Controls views have their own header (`agent-operations/layout.tsx`). |
| `RecordHeader`, `RecordFacts` | The top of a client's or a cleaner's page |
| `DecisionResults` | What came of a decision, after its card has left |
| `StaffingStrip`, `Staffing` | Places needed, accepted, offered, open |
| `SplitBar`, `PartsBar` | A total and its parts, each labelled, with the denominator |

Tokens: `--orb-light`, `--orb-edge`, `--orb-base`, `--orb-contact` (the glass portrait and spheres) and `--agent-hue` by
`data-accent`, all in `violet-glass.css` and scoped to `data-operator`. Reduced transparency and forced colours drop the
images; `prefers-reduced-motion`, `html[data-motion="reduced"]` and calm mode drop the movement.

## Gaps

Contracts the backend doesn't have. Each surface shows the nearest true thing instead.

| Missing | What the screen does |
|---|---|
| A preference for notices inside the app (only email and text have categories) | Nothing pops up; the header count and Approvals carry it |
| An authorized search across cleaners | Search finds clients and pages, and links to the Cleaners filter |
| A record on `agentOutcomes.recent` | "Latest result" has no link |
| Work counted by hour of the week | No heatmap in Performance |
| An event linking a call-out to its later outcome | Home shows each event as its own; nothing joins them into one story |

Not checked: the real Next.js app signed in to a company, a screen reader, a physical phone.

A "Your team" console in the corner of every page was removed on December 24, 2026 (`e0f1094`). What needs a person is in
Home, Approvals and the header count; the corner keeps the agent chat button alone.

## Checks

```
node tests/visual/workforce.mjs [dir]          the journey, failures, search, touch, reduced motion, materials
node tests/visual/app.mjs <dir> home approvals …    pictures (VISUAL_SCALE=2 for people)
node tests/interaction/run.mjs [dir]           Playbooks, workflows, checkout, recovery
```

## Turning it off

Revert the change that added it. It is components, one stylesheet's tokens and class names; there is no schema, stored
data or permission behind it. The one backend edit is a word in a sentence in `convex/performance.ts`.
