# Selestial Workflows: visual builder and engine evaluation

Checked 12 December 2026 against revision `4a17aa6`. Versions and licences come from the npm registry on that
date; prices and licence details from vendor pages are noted as unverified where sources disagreed.

**Decision, 12 December 2026: AI Elements.** The map view is built from AI Elements' workflow components, copied
into `src/components/ai-elements` and adapted, on React Flow (`@xyflow/react` 13.1.0) with dagre (3.1.5) for the
layout. The list stays the default view. What was built and how to check it is in
[01-workflow-map.md](01-workflow-map.md).

## What the builder has to satisfy

From the implementation brief, the choices below are judged against these constraints:

- **Inside our stack.** Clerk, Next.js 16, Convex, the existing scheduler, outboxes and design system. No external
  automation service, no second database, no separate messaging pipeline.
- **List first, canvas second.** The readable vertical sequence is the default; an expanded canvas is a second view
  of the same definition, for complex paths.
- **Accessible.** Keyboard, screen readers, visible focus, reduced motion, text resizing, phone widths, and a tap or
  keyboard alternative to every drag.
- **Our look.** Existing tokens, dark mode and the Selestial palette, not a vendor theme.
- **Same logic for test and live.** Test runs use the live transition logic on a virtual clock.
- **Owners can step in mid-run.** Pause one run, skip an optional step, edit an unsent message, with each run
  pinned to the revision it started on.

## What the repository has today

- `src/components/app/agentic/workflow.tsx` (`WorkflowSteps`) already renders a workflow as an accessible ordered
  list with fixed (locked) steps, flags and a single open step. It is the right default view and stays.
- No graph or layout library is installed. No Convex components are installed (there is no
  `convex/convex.config.ts`).
- Durable timing already runs on `ctx.scheduler` (about 200 files under `convex/` use it) plus `convex/crons.ts`.
- `playbookVersions` stores before/after snapshots of agent settings; there is no workflow definition, revision,
  enrollment or wait table yet.
- Package manager: npm (`package-lock.json`). React 19.2.8, Next 16.4.6, Convex ^1.47.0.

## Recommendation

1. **Canvas: React Flow (`@xyflow/react`, MIT), only in the expanded canvas, loaded lazily.** It is the most
   maintained option, has real keyboard and ARIA support, renders our own React components as nodes (so our tokens,
   icons and buttons are used unchanged), and is what most agent-builder references are built on.
2. **Layout: `@dagrejs/dagre` (MIT)** for automatic top-to-bottom layout. Use ELK only if we later need ports or
   nested groups.
3. **Keep `WorkflowSteps` as the default, phone and screen-reader view.** Both views render from one typed
   definition through two pure adapters (`toSteps(definition)` and `toGraph(definition)`), so they cannot drift.
4. **Borrow, don't install, builder chrome.** Vercel's AI Elements workflow components (copy-in source built on
   React Flow) and the Synergy Codes Workflow Builder are good references for node anatomy, inspectors and the
   "+" insert control. Copy patterns into our design system; take no runtime dependency on either.
5. **Engine: our own pure transition function on the existing Convex scheduler, not a workflow framework.** One
   function `advance(revision, runState, event, now) → { runState, effects }` drives both live runs and test runs.
   Live runs persist state and hand effects to the existing domain handlers and outboxes; test runs feed a virtual
   clock and record effects without executing them. See "Engines" for why `@convex-dev/workflow` is not the engine.
6. **Embed no full automation platform.** Each brings its own engine, database, auth or integration pipeline, which
   the brief rules out, and several have embedding licences.

## Candidates

### Canvas libraries

| Option | Licence | Latest | Fit | Verdict |
| --- | --- | --- | --- | --- |
| `@xyflow/react` (React Flow) | MIT | 13.1.0 (10 Dec 2026) | Custom React nodes, controlled state, pan/zoom/fit, keyboard focus on nodes and edges, `ariaLabelConfig`, live announcements. About 50 KB gzipped for the main bundle plus `@xyflow/system` and `zustand`. | **Adopt** for the expanded canvas |
| `@flowgram.ai/fixed-layout-editor` (ByteDance FlowGram, powers Coze) | MIT | 1.0.16 (Oct 2026) | Native fixed vertical layout with branches, which matches our list-first model closely. Built on `inversify` dependency injection and its own rendering model; smaller English-language ecosystem. | Runner-up if React Flow's free layout proves awkward |
| `sequential-workflow-designer-react` | MIT core, paid Pro | 0.40.4 (Sep 2026) | Purpose-built vertical sequence editor. SVG with its own theme; several editor features sit in the commercial Pro package. | Reject |
| `@joint/core` (JointJS) | MPL-2.0 | 4.3.5 | General diagramming; the editor features we need are in commercial JointJS+. | Reject |
| `rete` | MIT | 2.0.6 (last published Jun 2025) | Data-flow node editor, plug-in heavy, quieter maintenance. | Reject |
| `reaflow` | Apache-2.0 | 5.4.1 (last published Apr 2025) | ELK-based, maintenance risk. | Reject |
| GoJS, yFiles | Commercial | n/a | Strong layout and accessibility, but per-developer licensing and their own rendering. | Not needed unless React Flow fails the accessibility spike |

### Builder kits on top of React Flow

| Option | Licence | Latest | Notes | Verdict |
| --- | --- | --- | --- | --- |
| AI Elements workflow components (Vercel) | Apache-2.0, copy-in source | n/a | Canvas, node, edge, controls and toolbar as shadcn-style source files over `@xyflow/react`. Copied code we own and restyle; no extra runtime dependency. | **Use as a starting point**, restyled to our tokens |
| `@workflowbuilder/sdk` (Synergy Codes) | Apache-2.0 community, paid enterprise | 4.0.0 (10 Dec 2026) | Full builder with properties panel and validation. Peer-depends on `@xyflow/react` ^12 (not 13) and pulls in an Ace editor, JSON Forms, i18next, notistack, AJV and a pinned `@base-ui/react`. Brings its own design language. | Reference only |
| `@inngest/workflow-kit` | Apache-2.0 | 0.1.3 (last published Apr 2025) | Editor plus engine, but the engine needs the Inngest service, and the editor depends on both `reactflow` 11 and `@xyflow/react` 12. | Reject |
| React Flow Pro templates (Workflow Editor, AI Workflow Editor) | Commercial subscription | n/a | Next.js templates for exactly this kind of editor. Official pages listed different monthly prices on the day checked; access to updates is tied to an active subscription. | Optional purchase to save time; not required |

### Full platforms (reference for patterns, not for embedding)

| Option | Why not embed |
| --- | --- |
| n8n | Sustainable Use Licence; embedding in a product needs a paid Embed licence. Own engine, database and credentials store. |
| Activepieces | MIT community edition, but white-label embedding is a paid tier, and it runs its own engine, Postgres and Redis. |
| Vercel Workflow Builder template | Apache-2.0 and a close visual reference (React Flow canvas, AI-generated workflows, node config panels), but it runs Workflow DevKit with Postgres/Drizzle and Better Auth: a second engine, database and auth. |
| Sim (simstudioai/sim) | Apache-2.0 per the repository (confirm before copying code). Standalone server with Postgres and pgvector. |
| Langflow, Flowise, Dify | Not evaluated in depth: each is a standalone server with its own storage and runtime. |
| OpenAI Agent Builder | OpenAI's documentation lists it as deprecated with a shutdown date of 30 November 2026. |

### Layout engines

| Option | Licence | Latest | Verdict |
| --- | --- | --- | --- |
| `@dagrejs/dagre` | MIT | 3.1.5 | **Adopt.** Small, layered top-to-bottom layout; React Flow ships an official example. |
| `elkjs` | EPL-2.0 OR GPL-3.0-or-later | 0.12.2 | Only if we need ports or nesting. Much heavier, and the licence needs a review before shipping. |

### Engines

| Option | Licence | Latest | Verdict |
| --- | --- | --- | --- |
| Own transition function on `ctx.scheduler` | n/a | n/a | **Adopt.** Explicit, queryable run state in our own tables; same function for test runs; fits export and deletion registries. |
| `@convex-dev/workflow` | Apache-2.0 | 0.5.1 (Dec 2026) | Not as the engine (reasons below). Reasonable later for internal, single-purpose processes. |
| `@convex-dev/workpool` | Apache-2.0 | 0.5.1 | Defer. Bounded parallelism and retries for effects; the existing outboxes already retry. Requires Convex ^1.47. |
| Inngest, Temporal, Trigger.dev | Various | n/a | Excluded: external automation services. |

**Why not `@convex-dev/workflow` as the engine.** It is the strongest framework candidate: it runs inside our
Convex deployment (no external service), and gives durable `sleep`, `awaitEvent`/`sendEvent`, retries, cancel,
restart, reactive status and an exactly-once `onComplete`. It loses on the requirements specific to owner-editable
workflows:

- It replays a deterministic journal. Owner interventions that change a run's future (skip an optional step, edit
  an unsent message, resume against fresher rules) conflict with replay and fail as determinism violations unless
  modelled as events.
- Parallel steps wait for all of them (`Promise.all` semantics), so "acceptance, decline, expiry or manual cover,
  whichever comes first" needs a scheduled `sendEvent` to model the timeout anyway.
- Run history lives in the component's own tables, which our app cannot index by company, client or visit, and
  which must be cleaned up separately for export, retention and company deletion. Completed workflows are not
  cleaned up automatically.
- Test runs on a virtual clock would still need a second runner over the same logic.
- It is pre-1.0.

## How the pieces fit

```mermaid
flowchart TD
  D["Workflow definition<br/>(typed, validated on the server)"] --> L["toSteps() → WorkflowSteps<br/>default, phone and screen-reader view"]
  D --> G["toGraph() + dagre → React Flow canvas<br/>expanded view, lazy-loaded"]
  D --> P["Published revision (immutable)"]
  P --> A["advance(revision, runState, event, now)<br/>→ runState + effects"]
  A -->|live| E["Convex mutation: save run state,<br/>effects → domain handlers and outboxes,<br/>waits → ctx.scheduler.runAt"]
  A -->|test run| S["Virtual clock: effects recorded,<br/>never executed"]
```

## Using React Flow here: notes and risks

- **Version.** 13.0.0 was published on 16 November 2026 and 13.1.0 on 10 December 2026. The 13 migration notes were
  not reviewed for this evaluation: pin an exact version and run the spike below before building on it.
- **Bundle.** Load the canvas with `next/dynamic` only when the expanded view opens; the list view adds nothing.
- **Accessibility.** Turn on `nodesFocusable` and `edgesFocusable`, write owner-language strings through
  `ariaLabelConfig` and `ariaLiveMessage`, and use `autoPanOnNodeFocus`. A 2D canvas is still harder for screen
  readers than a list, so the canvas is never the only path: every canvas action (insert, move, reconnect, delete)
  also exists in the list and the inspector, which covers the "tap or keyboard alternative to every drag" rule.
- **Styling.** Import only `@xyflow/react/dist/base.css` and style nodes, edges and controls with our tokens,
  including dark mode and reduced motion for animated edges.
- **Next 16.** Client components only. Read the relevant guide in `node_modules/next/dist/docs/` before
  integrating, as `AGENTS.md` requires.

## Next step: a one-day spike

1. `npm install --save-exact @xyflow/react@13.1.0 @dagrejs/dagre@3.1.5`
2. Render the fictional Oak Street callout definition as both the list and the canvas from one fixture.
3. Check keyboard-only use, an axe scan, dark mode, a 375 px width, 200% text, and the bundle change in the build
   output.
4. Record go or no-go in [ledger.md](ledger.md). If no-go, try FlowGram's fixed-layout editor next.

## Sources

- npm registry metadata for every package above (versions, licences, peer dependencies), read on 12 December 2026.
- React Flow: [reactflow.dev](https://reactflow.dev/), [accessibility](https://reactflow.dev/learn/advanced-use/accessibility),
  [ariaLabelConfig](https://reactflow.dev/api-reference/types/aria-label-config),
  [layouting](https://reactflow.dev/learn/layouting/layouting), [Pro pricing](https://reactflow.dev/pro/pricing),
  [AI workflow editor template](https://reactflow.dev/ui/templates/ai-workflow-editor).
- AI Elements: [workflow example](https://elements.ai-sdk.dev/examples/workflow), [canvas](https://elements.ai-sdk.dev/components/canvas).
- Convex: [Workflow component](https://www.convex.dev/components/workflow), [get-convex/workflow](https://github.com/get-convex/workflow)
  (README of 0.5.1 read from the npm package).
- FlowGram: [introduction](https://flowgram.ai/en/guide/getting-started/introduction).
- Synergy Codes Workflow Builder: [technical overview](https://synergy-codes.gitbook.io/workflow-builder/overview/technical-overview).
- Inngest Workflow Kit: [reference](https://www.inngest.com/docs/reference/workflow-kit).
- Vercel Workflow Builder: [announcement](https://vercel.com/blog/workflow-builder-build-your-own-workflow-automation-platform),
  [vercel-labs/workflow-builder-template](https://github.com/vercel-labs/workflow-builder-template).
- n8n: [Embed](https://n8n.io/embed). Activepieces: [white-label pricing](https://www.activepieces.com/blog/activepieces-white-label-pricing-cost-by-plan-2026) (vendor-written).
- Sim: [simstudioai/sim](https://github.com/simstudioai/sim).
- OpenAI: [Agent Builder guide](https://developers.openai.com/api/docs/guides/agent-builder).
