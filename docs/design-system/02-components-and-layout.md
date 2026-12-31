# Components and layout

All shared controls live in `src/components/ui/` and keep their existing APIs; nothing was regenerated from a registry,
and icons still come through the adapter `@/components/icons`.

## Buttons (`button-variants.ts`)

| Variant | Look | When |
|---|---|---|
| `default` / `primary` | Violet #6838ef, hover #582bd9, pressed #5126c7, white text | The one action a view is about |
| `outline` | White, `line-strong` edge, `elevation-xs`, neutral hover | The usual second action |
| `secondary` | Lavender fill, violet text | A secondary action that belongs to the brand |
| `subtle` | `surface-secondary` fill | A dense row of actions (toolbars, cards) |
| `ghost` | No edge; neutral hover | Toolbars, icon buttons |
| `ai` | Pale lavender with a lavender edge | Asks the agent (AskAbout); never competes with the primary |
| `destructive` / `destructive-outline` | #c52b36 fill / red edge | Removing or cancelling something real |
| `link` | Violet text | Inline navigation |

Heights are the control scale (32 / 40 / 44px; compact density 28 / 34 / 44). Labels are 14px at 550. Focus keeps the
solid 2px ring with an offset: the brief's 16% halo alone is not reliably visible, so it is only ever an addition.
On public pages the `ui-btn-*` markers still give filled buttons the brand gradient.

## Fields and selection

- **Input** (`input.tsx`): a faint fill, the soft `field-border` edge, violet edge plus a 3px 16% halo on focus, red on
  invalid, `surface-secondary` when disabled.
- **Select, combobox, menus** (`selection/tokens.ts`): popups on `elevation-lg`; inside the workspace the highlighted
  option is neutral grey (`--option-highlight`), so lavender means selected. Public pages keep their accent tint.
- **Dialogs and sheets**: `elevation-xl` inside the workspace (`--overlay-shadow`), the old deep shadow elsewhere.

## Chips and badges

Square (6-8px radius), no edge, on the status soft fills: `bg-status-success-soft text-status-success` and so on.
Neutral: `bg-surface-secondary text-fg-tertiary`. Counts: a 20px lavender square (`bg-brand-soft text-brand-pressed`).
Filter chips: an 8px-radius outlined chip, Soft Lavender with a violet edge when chosen. No rounded-full pills.

## Cards and panels

`Card` / `Panel`: white, `line` edge, `elevation-xs`, 14px radius. Decision cards edge in red only when a deadline is
missed; a coming deadline is said by its badge alone. Explanations inside a card (what approving authorizes) are a plain
`brand-subtle` band, without a second border.

## Page header

`PageHeader` (`src/components/app/layout.tsx`): title `type-page` (26/34 at 640), lead `type-ui` in `fg-secondary`.
`size="compact"` gives `type-section` (18/26) for a page inside a dense workspace. Actions: secondary first, primary last.

## Shell

- Sidebar 256px (`--app-sidebar-width: 16rem`), rows at `--density-nav` with `type-nav`, neutral hover, the open page in
  Soft Lavender with a violet bar. Department tabs size to their labels. Status badges are square soft chips.
- Collapsed, the sidebar is 64px (`--app-sidebar-rail-width`): icons and portraits, each with a tooltip (`ui/tooltip.tsx`)
  and an accessible name that says what its badge says. An agent's work tabs open beside it. The button is at the left of
  the header; the choice is kept per person and company in the browser. On a phone the bar and its More menu always hold the full list. The
  shell sets `--app-sidebar-width` for both states, so anything placed beside the sidebar uses that and follows it.
- Header: Calendar and Approvals are quiet outlined links; waiting decisions are a lavender count, not an orange button.
- Edges between chrome and page are `line-subtle`.

## Inbox

- Grid on the page's own container: one pane below 48rem; list and conversation from 48rem; all three from 68rem, with
  `clamp(17.5rem, 25cqi, 21rem)` for the list and `clamp(16.25rem, 23cqi, 20rem)` for details.
- Rows: at least `--density-inbox-row`; avatar 38px, name 14px, preview 13px, time `type-meta`. Open row Soft Lavender,
  hover neutral.
- Bubbles at `type-body` (15/22): a person's reply Deep Plum with white text, an agent's or Selestial's own Soft
  Lavender with the sender named above, incoming `surface-secondary`, internal notes warm with a lock.
- The composer is 15/22 on a desk and 16px on a phone (so iOS doesn't zoom).

See also `docs/inbox/00-architecture.md` and `docs/inbox/01-redesign-handoff.md`.
