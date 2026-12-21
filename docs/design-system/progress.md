# Design-system transformation: progress

Working record for the enterprise design-system brief (December 15, 2026), so the work can resume after an
interruption. Branch `claude/wizardly-feynman-wmvt4s`, PR #354. Nothing here was deployed; no live messaging,
billing or provider was contacted. Every check ran against the development fixtures in `tests/interaction/mocks`
and `tests/visual/`.

## Stages

| Stage | State | Commit | Notes |
|---|---|---|---|
| 1 Audit | done | - | Baseline captures of all 211 harness screens at dbfe0d4. Findings below. |
| 2 Tokens | done | d3b57b7 | Roles, type scale, elevation, motion, density; density preference. |
| 3 Components | done | cddfcd7 | Button variants (subtle, ai), fields, menus, dialogs, badges. |
| 4 Shell and navigation | done | e95d431 | 256px sidebar, density rows, quiet header links. |
| 5 Inbox | done | 14687ea | Fluid columns, lavender selection, Deep Plum replies, 15/22 messages. |
| 6-9 Screens, motion, states | done | later commits | Home, Approvals, Clients, sidebar badges, filter chips; motion tokens on controls. |
| 10-12 Verify, test, document | done | final commit | Checks below; docs in this folder. |

## Audit findings (Stage 1)

- Text in the signed-in app is governed by `:root:has([data-app-text])` in `globals.css`; public pages, booking
  pages and portals never carry the mark. All operator-only changes go through that scope.
- The light theme inverts the brand scale (`brand-50` is the darkest). A pale lavender is `bg-brand-soft` (new) or
  `#eee8ff`, never `bg-brand-50`.
- Radius is derived from `--radius` (0.5rem in the app): 4.8 / 6.4 / 8 / 11.2 / 14.4px. Already within the brief's
  component ranges, so the multipliers are unchanged (changing them would reach the public pages).
- Tailwind's shadow utilities inline their values, so elevation is new `--elevation-*` variables used as
  `shadow-(--elevation-sm)`.
- Inter Variable ships a weight axis only (no `opsz`); no optical-size axis is configured anywhere.
- `components.json` names lucide, but every component uses Phosphor through `@/components/icons`. The adapter is
  untouched; no generator was run.
- Home: decision cards are busy (orange edges, lavender explanation boxes, many chips) and a grey skeleton block
  sits empty mid-page. Clients: pill-shaped attention chips and filters. Sidebar 272px with 38px rows.
- Font smoothing on macOS cannot be checked from this Linux container; captures are Chromium on Linux.

## Decisions

- New role tokens (`--surface-*`, `--fg-*`, `--line-*`, `--state-*`, `--status-*`, `--brand-*`, `--elevation-*`,
  `--duration-*`, `--density-*`) are defined on `:root` / `.dark` under new names, so pages that don't use them are
  unchanged. The operator scope maps the older shadcn names onto them.
- Weights: normal 450, medium 550, semibold 620, bold 650; body 450; headings 620; h1 640 at -0.02em.
- `info` becomes blue (#245cbe) inside the app, so purple means brand only.
- Density: comfortable default, compact saved per browser (`selestial.density.v1`), set as `data-density` on
  `<html>` by `DensityPreferences`; chosen in Settings beside Motion.
- Named type utilities `type-display` ... `type-meta` (end of `globals.css`).

## Modified files

Tokens and scope: `src/app/globals.css`. Components: `src/components/ui/button-variants.ts`, `input.tsx`, `badge.tsx`,
`dialog.tsx`, `sheet.tsx`, `selection/tokens.ts`. App: `layout.tsx` (PageHeader), `shell.tsx`, `sidebar.tsx`,
`agentic/ask.tsx`, `overview/{decision-card,overview-view,live-team,team-at-work}.tsx`, `clients/directory.tsx`,
`screens/decisions.tsx`, `jobber/{records,findings}.tsx`, `reason-picker.tsx`, `settings/overview.tsx`,
`screens/inbox/{frame,list,thread,composer}.tsx`, `screens/email-inbox.tsx`. New: `src/components/density/` (+ test).
Tests and harness: `tests/visual/{app.mjs,app-entry.tsx,app-fixture.ts,inbox-checks.mjs}`,
`screens/inbox/inbox-screen.test.tsx`. Docs: `docs/design-system/`, `docs/inbox/01-redesign-handoff.md`.

## Checks run (final)

- `tsc --noEmit`: clean. `eslint .`: 0 errors, 14 warnings, all in files this work did not touch.
- `vitest run`: 638 files passed, 2 skipped; 5,476 tests passed, 25 skipped.
- Interaction harness: 85/85.
- Visual harness: 211/211 screens (5 sizes, both themes); twelve-viewport sweep (`VISUAL_SIZES=all`) on Home,
  Approvals, Clients, Controls, the Inbox and the Dispatch playbook: 220/220 with no overflow or misaligned controls.
- Inbox checks (pane boundaries at 48/68/84rem, type, contrast, 200% zoom, phone flows): 0 problems.
- Public buttons (`site-buttons`): pixel-identical to the baseline in every size and theme.
- `npm run build` without deploy settings: exit 0.

All of it against development fixtures; nothing was deployed and no live provider was contacted.

## Open issues and limits

- macOS font smoothing and Safari/Firefox rendering were not checked (Chromium on Linux only).
- Screens outside the harness's 211 were not rendered; they take the tokens but were not looked at one by one.
- Playbook tabs and long sidebar work-tab names truncate at 1366px, as before; both scroll or carry a tooltip.
