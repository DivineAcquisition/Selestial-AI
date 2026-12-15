# Agentic visual experience · progress

Branch `feat/agentic-visual-experience-commercial-ui`, stacked on `codex/agent-workspaces` (draft PR #342,
conversational workspaces for the seven released agents). That PR owns the agent roots, briefings, embedded
conversation, history, Recruiter's bound application draft and the preservation ledger
([workspaces.md](workspaces.md)). This branch adds what sits around it and does not reimplement any of it. When
#342 moves, rebase this branch onto it; when #342 merges, retarget this PR to `main`.

## Status

| # | Phase | State |
| --- | --- | --- |
| 01 | Repository discovery and design research | Done (below) |
| 02 | Functionality preservation matrix | Owned by #342 ([workspaces.md](workspaces.md)); re-checked, nothing removed here |
| 03 | Shared conversational workspace | Owned by #342 |
| 04 | Interactive artifact system | **This branch:** frame, typed registry, lifecycle phase, resizable split |
| 05 | Recruiter reference | #342 binds the draft; this branch frames it (phase, record link, progress strip) |
| 06 | Execution visualization | **This branch:** progress plan in the preview, compact strip, single inline line |
| 07 | Visual workflow modes (Build / Preview / Live) | Not started. Read-only map exists (`agentic/workflow-map.tsx`) |
| 08 | Multi-agent handoff journeys | Not started. Inventory below |
| 09 | Remaining agent workspaces | Owned by #342; every agent gets this branch's preview and progress |
| 10 | Contextual record previews | Not started. `agentic/record-split.tsx` and `detail-panel` exist |
| 11 | Commercial refinements | Partly: status and decision tones, preview toggle words |
| 12 | Motion | Partly: phase and status changes, step arrival (existing `motion/live`) |
| 13 | Empty states | Not started. `agentic/empty.tsx` is the base |
| 14 | Performance and accessibility | Checked for this branch's changes (below) |
| 15 | Regression testing | Run for this branch (below) |

## 01 · Discovery

**Already complete before this branch.** Inter typography and control heights (#323), motion that follows the
record with Standard, Calm and Reduced (`motion/live.tsx`, `motion/changes.ts`, `motion/preferences.tsx`,
#323 and #336), the agent orb's working and waiting states, the inline run timeline with plain-word steps and
inline approvals (`agent-chat/run.tsx`), AI Elements canvas, node and edge adapted for the read-only workflow
map, the handoff chip, and #342's briefings and split preview.

**Gaps this branch closes.**

- While an agent prepared something, the preview stayed closed until a visual output existed. The owner saw
  progress only as a growing timeline inside the chat.
- The preview had no state. "Application preview" looked the same while the agent was changing it, waiting on
  an approval or after a failure.
- The split was fixed at 54% and could not be resized.
- The header status did not change tone with the agent's activity, and the change was not animated.
- Decision rows alternated emerald and orange by position, so colour carried no meaning.
- The narrow-screen toggle read "Conversation" on desktop, where the conversation is already visible.

**Duplication avoided.** One run model feeds both the inline timeline and the preview. The preview phase reuses
`LiveStatus`. The split reuses #342's container queries. No new animation system and no new dependency.

**Still open, in order.** Workflow Build/Preview/Live modes; handoff journeys; Attio-style record previews
across lists; empty states; the per-agent outputs in sections 12 to 19 of the brief (estimate, schedule, recovery,
inspection and campaign previews), each of which needs its record bound to a thread the way #342 bound
Recruiter's application.

### Handoff inventory

`agentic/handoff.tsx` recognises exactly these recorded events:

| Event | From → to |
| --- | --- |
| `prospector.handed_off` | Prospector → Sales |
| `opportunity.booked` | Sales → Dispatch |
| `<subject>.taken_over` for opportunity, application, care_request, dispatch, quality_case, retention_case | Owning agent → person |
| `<subject>.handed_back` for the same subjects | Person → owning agent |

Recruiter → Dispatch, Dispatch → Quality, Quality → Retention, Care → Dispatch and Marketing → Sales have no
event yet. Journeys must not be drawn for them until the backend records one.

## External references

Researched for patterns, not to copy products. Sources: AI Elements docs and registry, Linear's agent
interaction guidelines, lemlist help centre, Attio changelog, OpenAI's Canvas launch, n8n execution docs.

| Reference | What makes it work | Adopted here | Where |
| --- | --- | --- | --- |
| [AI Elements](https://elements.ai-sdk.dev) Plan, Task, Tool, Confirmation | Steps as collapsible states; approval as its own component | Step states (done, working, next, needs approval, couldn't, skipped); approval stays a separate card | Preview progress, inline run |
| [Linear agent interaction](https://linear.app/developers/agent-interaction) | Session record with typed activities; ephemeral activity replaced by the next | Only the current action shimmers; the plan is the record, never the model's words | Preview progress |
| [Claude artifacts](https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them) / [ChatGPT Canvas](https://openai.com/index/introducing-canvas/) | Output beside the conversation; chat continues while it changes | Preview opens once work is prepared, keeps the draft, widens, resizes, closes | Every agent thread |
| [lemlist sequences](https://help.lemlist.com/en/articles/8290177-how-to-use-conditions-in-your-campaign-sequence) and [preview](https://help.lemlist.com/en/articles/10191432-preview-your-campaign-before-sending) | Ordered branches with an Else; per-recipient preview before launch | Planned for workflow Preview mode | Phase 07 |
| [n8n executions](https://docs.n8n.io/workflows/executions/manual-partial-and-production-executions) | Test runs vs production runs, clearly separated | Planned: Preview never sends; Live reads recorded executions | Phase 07 |
| [Attio record overview](https://attio.com/changelog/record-overview-page) | Overview first, tabs second; stay in the list | Planned for record previews | Phase 10 |
| Vercel deployments, Stripe | Status chip with one tone per state, numbers in tabular figures | Phase chip tones; tabular step counts | Preview header |

## Design system and Figma

No Figma connection is available in this session, so nothing was read from or written to Figma. The production
tokens stay the single source; a Figma library should mirror them by name rather than define its own.

| Figma style or component | Production source |
| --- | --- |
| Color / Brand 500 `#6838EF`, Brand 600, Brand 50 `#EEE8FF`, Brand 300 (link and eyebrow) | `src/app/globals.css` `--color-brand-*` |
| Color / Success, Warning, Destructive, Muted (each with `/10` tint) | `globals.css` semantic tokens |
| Type / Inter Display ramp, `text-2xs` 12/16 | `src/lib/fonts.ts`, `globals.css` |
| Radius / lg 0.75rem, xl, 2xl (preview frame) | `globals.css` `--radius-*` |
| Button / primary, secondary, outline, ghost × sizes | `src/components/ui/button-variants.ts` |
| Agent / Orb (idle, working, waiting) | `agent-chat/orb.tsx`, `.agent-orb` |
| Agent / Status chip (ready, working, waiting, paused, offline) | `agent-workspace/workspace.tsx` header |
| Artifact / Frame header, Phase chip (7 phases) | `agent-workspace/artifact.tsx`, `execution-view.tsx` |
| Artifact / Progress step (6 states), Progress strip | `agent-workspace/execution-view.tsx` |
| Artifact / Split handle | `agent-workspace/artifact.tsx` `SplitHandle` |
| Workflow / Node, Outcome edge | `components/ai-elements/node.tsx`, `edge.tsx` |
| Motion / state 160ms, enter 220ms, leave 180ms | `motion/live.tsx` `DURATION` |

## Components

**Built.** `execution.ts` (run → plan steps, phase, progress words; pure and tested), `execution-view.tsx`
(`ExecutionPlan`, `ExecutionStrip`, `PhaseChip`), `artifact.tsx` (`ARTIFACTS` registry, `ArtifactFrame`,
`useSplit`, `SplitHandle`).

**Changed.** `workspace.tsx` (preview opens for prepared work, frame, resizable split, animated status tone,
clearer toggle), `run.tsx` and `conversation.tsx` (`compactWork`: one running line when the preview shows the
steps), `briefing.tsx` (decision tone by urgency).

**Reused.** `LiveList`, `LiveRow`, `LiveStatus`, Calm and Reduced preferences, the run view from
`api.agentChat.thread`, `Button`, icons, #342's container queries and drafts.

### Rules the preview keeps

- A step is shown only from a recorded run step: a returned tool step, or a label the model's last turn asked
  for and that has not returned. Asked labels disappear once the run ends. No percentages, no estimates, no
  model text, no inputs, no ids.
- The preview opens only after a step changed or prepared something (`executed`, `executed_reported`,
  `proposed`). Lookups stay in the chat.
- Approvals are decided in the conversation, where the existing hold-to-approve card and its permissions live.
  The preview says it is waiting; it has no approve button.
- The registry lists only kinds that exist. Adding one means binding a record first.

## Verification

| Check | Result |
| --- | --- |
| Unit (`execution.test.ts`, `artifact.test.ts`) | 9 tests pass |
| Related suites (agent-workspace, agent-chat, motion, agentic) | 53 tests pass |
| Full Vitest suite | 623 files, 5,412 tests pass (2 files, 25 tests skipped as before) |
| Browser: new check, progress running → approval → done, keyboard resize, dark, 390px | Pass |
| Browser: full interaction harness | 69 of 69 pass (68 existing + 1 new) |
| Type check (`tsc --noEmit`), ESLint on changed files | Pass |
| Local production build (`npm run build`, no deploy key, no Vercel env) | Pass |

Screenshots: [`docs/screenshots/agentic-visual/`](../screenshots/agentic-visual/README.md).

**Accessibility.** The split handle is a focusable separator with its value and text, arrow keys, Home, End and
double-click reset. Progress announces phase, count and current step through a polite status. Every state has
words, not only colour or motion. Spinners use `motion-safe`; rows use `LiveRow`, which Calm and Reduced quiet.

**Performance.** No dependency added. The progress view is a few list rows from data the thread query already
returns; nothing new is fetched or subscribed. The width is one localStorage key.

## Release

Ships with or after #342; no migration, no backend change, no flag needed. Roll back by reverting the branch:
the preview returns to #342's fixed 54% layout and runs show only inline.
