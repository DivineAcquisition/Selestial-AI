# Design-system transformation: progress

Working record for the enterprise design-system brief (December 15, 2026), so the work can resume after an
interruption. Branch `claude/wizardly-feynman-wmvt4s`, PR #354. Nothing here was deployed; no live messaging,
billing or provider was contacted. Every check ran against the development fixtures in `tests/interaction/mocks`
and `tests/visual/`.

## Stages

| Stage | State | Notes |
|---|---|---|
| 1 Audit | done | Baseline captures of all 211 harness screens taken at commit dbfe0d4. Findings below. |
| 2 Tokens | done | Roles, type scale, elevation, motion, density in `src/app/globals.css`; density preference. |
| 3 Components | in progress | |
| 4 Shell and navigation | pending | |
| 5 Inbox | pending | |
| 6-9 Screens, motion, states | pending | |
| 10-12 Verify, test, document | pending | |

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

Stage 2: `src/app/globals.css`, `src/components/app/layout.tsx` (PageHeader on `type-page`, `size="compact"`),
`src/components/density/preferences.tsx` (+ test), `src/app/(product)/layout.tsx`,
`src/components/app/settings/overview.tsx`, `tests/visual/app-entry.tsx`.

## Checks run

- Stage 2: typecheck clean, eslint clean on changed files, density and motion unit tests pass (21), full visual
  harness 211/211 rendered (`/tmp/.../scratchpad/stage2`).

## Open issues and blockers

- None blocking.
