# Violet Glass (December 24)

The signed-in workspace's material: a cool cloud canvas, deep plum type, a translucent navigation layer and precisely
lit violet controls. It is `src/app/violet-glass.css`, imported once by `globals.css`.

**Scope.** Every rule is held to `data-operator`, which two shells carry: the company
workspace's `AppShell` and HQ's `HqShell` (`src/components/hq/shell.tsx`). The admin console doesn't. Tokens sit on
`:root:has([data-app-text][data-operator])`, so dialogs, sheets, menus and toasts mounted under `<body>` get them, and
they leave with the shell when a route goes to a public page. Full-screen setup (company,
Recruiter and Founding, `gate.tsx`) carries the marker too, on `glass-canvas` with no sidebar, in both themes. `src/app/violet-glass.test.ts` checks this.

**Selestial's own public pages (December 24).** The main site, docs, partners, campaign pages, the booked-call page and
sign-in carry `data-site-glass` on their frame. They share the light tokens, trays and main action above; what only they
need is `src/app/violet-glass-site.css`: `glass-float` (the header bar), `glass-card`, `glass-button` (a second action that
isn't a `Button`) and `glass-band` (an alternating chapter). They are always light. Not marked, on purpose: the
staff console, and every page in a cleaning company's own brand (booking, applying, the texted links).

## Where the glass is

| Surface | Class | What it does |
|---|---|---|
| Page | `glass-canvas` | A violet bloom at the upper right and a faint cool reflection at the left edge, gone within the first screen. None on a full-screen tool (`data-page="full"`). |
| Header | `glass-bar` | The one real `backdrop-filter`. Opaque where it is unsupported and under reduced transparency. |
| Sidebar, phone drawer | `glass-nav`, `glass-nav-solid` | Fill, inner highlight and a soft cast shadow. No blur: nothing scrolls behind them. |
| Open page in the navigation | `glass-lens` | Lavender lens, strong ink, semibold label. |
| Header links, assistant, bell, theme | `glass-control` | One family of capsules. |
| Home's greeting | `glass-hero` | The one feature surface (24px corner), with Selestial's own house illustration (`HomeArt`) in a column of its own. On a morning after agents worked, it holds the night's arc instead ([06-threads.md](06-threads.md)). |
| Main action | `ui-btn-primary` / `-default` / `-gradient` | `--primary-paint` over the variant's flat violet; reflection, edge and halo in `--primary-shadow`. |
| View switches | `trayGroup`, `trayItem`, `trayOn` | A recessed tray with the choice raised. Home's Today / Performance (`data-tray="lead"`) inks the choice violet. |

Tables, forms, menus, messages, calendar cells, workflow nodes and dialogs are opaque. Rows and nodes never have a filter.

## Tuning

| Token | Changes |
|---|---|
| `--glass-bloom`, `--glass-sky` | How much light the canvas, sidebar and greeting carry |
| `--glass-fill`, `--glass-blur` | How translucent the header and sidebar are |
| `--glass-line`, `--glass-rim`, `--glass-lift` | Panel edge, inner highlight and shadow |
| `--glass-lens`, `--glass-lens-shadow` | The selected place in the navigation |
| `--primary-paint*`, `--primary-shadow` | The main action |
| `--tray-*` | Every view switch |
| `--radius` | Every corner: 10px controls, 14px rows, 18px panels and dialogs |
| `--badge-radius` | Status badges |

## Contrast (WCAG AA)

| Pair | Light | Dark |
|---|---|---|
| White on the lightest stop of the main action | 5.0 | 5.0 |
| Selected ink on its wash | 7.2 | 8.6 |
| Supporting text on the working surface | 7.3 | 8.8 |
| Field edge on the field's own fill | 3.2 | 3.9 |

`text-brand-600` and `text-brand-700` are readable violet text in both themes inside the shell. In dark they are light,
so they are never a fill under white text: use `bg-brand-500` or a literal violet.

## The dark theme

No surface of ours is white in it. `src/components/theme/dark-surfaces.test.ts` fails on a light colour written into a
class list (`bg-white`, `bg-[#f8f9fc]`) with no `dark:` partner: the theme's text is pale and disappears on it. Reach for a
token that follows the theme first; each is the same colour as the literal in the light theme.

| Instead of | Use |
|---|---|
| `bg-white` | `bg-card` |
| `bg-[#f8f9fc]` | `bg-surface-canvas` |
| `bg-[#eee8ff]`, `bg-[#f6f3ff]` | `bg-brand-soft`, `bg-brand-subtle` |
| `text-[#211a35]` | `text-strong` |
| `text-[#5126c7]`, `text-brand-500` on a card | the same, with `dark:text-brand-300` |

What stays light on purpose: buttons and marks on a violet panel, initials, a logo's tile, and pictures of what a customer
sees (an ad, a booking page, an email). They carry their own dark ink.

To measure it, `VISUAL_THEME=dark VISUAL_CONTRAST=1 VISUAL_SIZES=1440 node tests/visual/app.mjs <dir> [screen ...]` writes
`contrast.json`: every piece of text under AA against the pixels really behind it, and every light surface.

## Rules

- One lit main action per task area. Neutral actions stay quiet; destructive actions keep their own red.
- Green, amber and red keep their operational meanings, always with words or an icon.
- No decoration says anything about what an agent is doing, and none of it moves.

## Turning it off

Revert the change that added it. The look is one stylesheet plus class names in shared components, with no data, route
or permission behind it. Removing only the `@import` is not enough: the shell's surfaces (`glass-*`) are painted there.
