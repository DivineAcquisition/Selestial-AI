# Foundations

## Principles

1. **Calm by default.** One filled action per view, neutral hover, lavender only for what is selected or what the
   agents did. Status colour is words first; colour repeats it.
2. **Roles, not colours.** Components name a role (`text-fg-secondary`, `bg-state-hover`, `border-line`), never a hex
   value, so both themes and both densities follow without a component change.
3. **Readable at a glance, comfortable for hours.** Interface text 14/20; anything read rather than scanned (messages,
   notes, agent replies) is 15/22.
4. **Honest.** Nothing on screen is invented: no simulated typing, progress, metrics or confidence. Empty and loading
   states say what is true.

## Colour roles

Defined on `:root` and `.dark`; utilities via `@theme inline` (`bg-surface-secondary`, `text-fg-tertiary`...).

**Choosing the theme.** The workspace is light unless the person picks Dark or "Match this device", from the header's
sun/moon button, the account menu's Dark theme switch, or Settings (beside Motion and Density). The choice is kept per
browser (`selestial.theme.v1`, src/components/theme). A script in the root `<head>` puts `.dark` on `<html>` before the
first paint, on `/app` pages only; `ThemePreferences` in the `/app` layout keeps it in step and removes only a class it
set (`data-theme-set`). Every new screen must read correctly in both themes: the visual harness captures each in light
and dark.

| Role | Light | Use |
|---|---|---|
| `surface-canvas` | #f8f9fc | The page behind panels |
| `surface` (primary) | #ffffff | Panels, cards, fields |
| `surface-secondary` | #f4f5f7 | Filled search, incoming bubbles, neutral chips |
| `surface-tertiary` | #eceef2 | Wells inside a secondary surface |
| `surface-inverse` | #211a35 | Deep Plum: a person's own reply |
| `fg-heading` / `fg` | #171520 / #211a35 | Headings / body |
| `fg-secondary` | #505766 | Supporting text (7.3:1 on white) |
| `fg-tertiary` | #626b7a | Metadata (5.4:1 on white, 4.9:1 on secondary) |
| `fg-disabled` | #949baa | Disabled controls only (WCAG exempt) |
| `line-subtle` / `line` / `line-strong` | #eceef2 / #dfe2e8 / #c8cdd7 | Dividers / panel edges / button edges |
| `line-field` | #898f9e | A field's edge where contrast is raised (`prefers-contrast: more`), and older pages |
| `field-border` / `-hover` | #dad5ea / #b9aee2 | A field's edge in the app and on our own site: a soft line around a faint fill (`node tests/visual/fields.mjs` finds any darker) |
| `state-hover` / `-active` / `-selected` | #f2f3f6 / #e9ebf0 / #eee8ff | Interaction states |
| `brand-hover` / `-pressed` / `-soft` / `-subtle` | #582bd9 / #5126c7 / #eee8ff / #f6f3ff | The violet's states and tints |
| `status-success` / `warning` / `danger` / `info` | #087653 / #995800 / #c52b36 / #245cbe | Words and icons |
| `status-*-soft` | #e7f5ef / #fdf3e3 / #fdecec / #eaf1fc | Chip fills (every pairing ≥ 4.87:1) |

Inside the workspace the older shadcn names map onto these (`muted-foreground` → `fg-secondary`, `border` → `line`,
`control` → `line-strong`, `field` → `field-border`, `info` → `status-info` (blue, so purple means brand only)).

**The light theme inverts the brand scale** (`brand-50` is the darkest). For a pale lavender use `bg-brand-soft`.

## Typography

Inter Variable (a weight axis only; no optical-size axis is set). Weights are Inter's own continuous values.

| Utility | Size / line | Weight | Tracking | Use |
|---|---|---|---|---|
| `type-display` | 30 / 38 | 650 | −0.03em | Home's greeting |
| `type-page` | 26 / 34 | 640 | −0.02em | Page titles (PageHeader) |
| `type-section` | 18 / 26 | 620 | −0.015em | Sections; compact PageHeader |
| `type-card` | 16 / 24 | 600 | −0.01em | Card titles |
| `type-body` | 15 / 22 | 440 | −0.003em | Messages, notes, long reading |
| `type-ui` | 14 / 20 | 480 | −0.005em | Interface text |
| `type-nav` | 14 / 20 | 520 | −0.005em | Navigation rows |
| `type-button` | 14 / 20 | 550 | 0 | Buttons and header links |
| `type-table` | 14 / 20 | 460 | 0 | Table cells (tabular numbers) |
| `type-support` | 13 / 18 | 450 | 0 | Help and supporting text |
| `type-meta` | 12 / 16 | 480 | 0.005em | Times, counts, badges (tabular numbers) |

Inside the workspace `font-normal` is 450, `font-medium` 550, `font-semibold` 620, `font-bold` 650; headings default to
620 and `h1` to 640. `text-xs` is 13/18 and `text-2xs` 12/16.

## Spacing and density

Comfortable is the default; compact is chosen per browser in Settings › Overview (`selestial.density.v1`, applied as
`data-density` on `<html>` by `DensityPreferences`).

| Token | Comfortable | Compact |
|---|---|---|
| `--density-nav` (sidebar row) | 36px | 32px |
| `--density-row` (table row) | 52px | 40px |
| `--density-pad` (card padding) | 24px | 16px |
| `--density-control` | 40px | 34px |
| `--density-inbox-row` | 72px | 64px |
| `--spacing-control-md` / `-sm` | 40 / 32px | 34 / 28px |

Deviation from the brief: comfortable navigation rows are 36px rather than 40px, which kept the sidebar's agent list on
one screen at 768px tall; compact Inbox rows are 64px and comfortable 72px (the brief's ~80 left two-line rows sparse).

## Radius

From `--radius` (0.5rem in the workspace): `rounded-sm` 4.8, `rounded-md` 6.4, `rounded-lg` 8 (buttons, fields, chips),
`rounded-xl` 11.2 (cards, rows), `rounded-2xl` 14.4 (panels, dialogs). Unchanged: already within the brief's ranges, and
changing the multipliers would reach the public pages.

## Elevation

Use as `shadow-(--elevation-sm)` (Tailwind's shadow utilities inline their values, so these are variables).

| Token | Value (light) | Use |
|---|---|---|
| `--elevation-xs` | 0 1px 2px /.04 | Panels, outline buttons |
| `--elevation-sm` | + 0 2px 4px /.03 | The selected segment |
| `--elevation-md` | 0 2px 4px /.04, 0 6px 12px /.06 | Hovered cards |
| `--elevation-lg` | 0 4px 8px /.05, 0 12px 28px /.09 | Menus and popovers (`--raised-shadow`) |
| `--elevation-xl` | 0 8px 16px /.06, 0 24px 48px /.12 | Dialogs and sheets (`--overlay-shadow`) |
| `--elevation-focus` | 0 0 0 3px violet /.16 | A halo beside a solid focus edge, never alone |

## Motion

| Token | ms | | Easing | Curve |
|---|---|---|---|---|
| `--duration-instant` | 80 | | `ease-standard` | (0.2, 0, 0, 1) state changes |
| `--duration-fast` | 120 | | `ease-enter` | (0.16, 1, 0.3, 1) arriving |
| `--duration-normal` | 180 | | `ease-exit` | (0.4, 0, 1, 1) leaving |
| `--duration-slow` | 260 | | | |
| `--duration-panel` | 320 | | | |

Use `duration-(--duration-fast) ease-standard`. Reduced motion (the device setting, or Settings › Motion) sets every
duration to 0 through `html[data-motion="reduced"]`.
