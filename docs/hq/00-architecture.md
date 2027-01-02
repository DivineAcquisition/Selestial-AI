# HQ: where Selestial runs its own business

`https://hq.selestial.io`. Built December 24, 2026, when Selestial's sales work moved out of the admin console.

| Host | For |
| --- | --- |
| `hq.selestial.io` | Selestial's own business: winning and keeping its own customers. Sales now; its own dashboard and agents next. |
| `admin.selestial.io` | Running the platform: support, companies, reliability, security, billing, trust. No sales pages. |
| `app.selestial.io` | Customers' workspaces. |

One codebase, one Vercel project and one backend serve all three. Moving the screens moved no records.

## What is where

- **Addresses:** each HQ section has its own top-level path. Sales is `/sales` (`src/app/(product)/sales`).
  Release notes is `/releases` (`src/app/(product)/releases`): product news about shipped changes, its approvals and its emails
  ([runbook](../releases/00-runbook.md)). It has capabilities of its own, `releases.edit` and `releases.approve`, so the Growth role doesn't see it.
- **Navigation:** `src/components/hq/nav.ts` draws the sidebar and the jump menu (⌘K).
- **Shell:** `src/components/hq/shell.tsx`, in Violet Glass (`docs/design-system/04-violet-glass.md`), light and dark.
- **Screens:** `src/components/hq/sales/*`. What each does: [Growth](../growth/00-architecture.md),
  [calls and the messages around them](../sales/demo-follow-up.md), [ad tracking](../marketing/meta-conversions.md),
  [partners](../partners/launch.md).
- **Old addresses:** `/staff/growth/…`, `/staff/acquisition…` and `/staff/tracking` redirect (`next.config.ts`).

Setup funnel (how far new companies get, and who is stuck) stays in the admin console: it is about customers' setup.

## Who can open it

The same sign-in and second factor as the admin console (`src/components/staff/gate.tsx`), then `growth.read`: the admin
and Growth roles. Support and reviewers are told it isn't theirs. The Growth role has only HQ. Each function checks its
own capability on the server; the sidebar only hides what a person couldn't open.

Booked calls (`convex/demoBookings.ts`) used to be readable by any staff role except Growth. Reading them now needs
`growth.read`, and recording who came needs `growth.edit`.

## Is Cal.com connected?

**Booked calls** opens with the answer, from what the backend accepted and refused (`demoBookings.calConnection`):

| Shown | Means |
| --- | --- |
| Bookings are getting in | A signed delivery was accepted after any refusal |
| Bookings are being refused | The latest delivery's signature didn't match: the secret in Cal.com and `CAL_WEBHOOK_SECRET` differ |
| Nothing received yet | The secret is set, and Cal.com hasn't sent anything |
| Not connected | `CAL_WEBHOOK_SECRET` isn't set |

## Turning the host on

1. Add `hq.selestial.io` to the Vercel project, and its CNAME record where the domain's DNS is kept (GoDaddy).
2. When `https://hq.selestial.io` answers, set `HQ_ORIGIN=https://hq.selestial.io` in Vercel (Production) and on the
   Convex production deployment, then redeploy.

Until then the pages open at `admin.selestial.io/sales`. Unsetting `HQ_ORIGIN` goes back to that.

## Adding a section (the dashboard, Selestial's own agents)

1. Add its path to `HQ_PREFIXES` in `src/lib/hosts.ts`. That gives it the host, the sign-in check and no caching.
2. Add the path to `ALLOWED_PREFIXES` in `src/lib/auth/routes.ts`, to `PRIVATE_PATHS` in `src/lib/seo/crawlers.ts`, and to
   the theme script (`src/components/theme/script.ts`).
3. Add a group to `HQ_NAV`, and a layout that wraps the pages in `Hq` (`src/components/hq/frame.tsx`), as
   `src/app/(product)/sales/layout.tsx` does.
4. Give its functions a capability of their own in `convex/lib/support/catalog.ts`. A `growth.*` one is open to the Growth
   role; any other is refused to it.
