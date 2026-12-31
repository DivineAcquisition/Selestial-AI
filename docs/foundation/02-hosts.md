# Hosts

One Vercel project answers on several hosts. The app decides what each host shows, in
`src/lib/hosts.ts`, applied by `src/proxy.ts`. This is routing, not access control: sign-in and every
read and write are checked elsewhere.

## The map

| Host | Setting | Shows |
|---|---|---|
| `www.selestial.io` | `NEXT_PUBLIC_SITE_ORIGIN` | The public site. The only host search engines may index. `selestial.io` redirects here in Vercel. |
| `app.selestial.io` | `APP_ORIGIN` | The signed-in workspace (`/app`), the sign-in pages (`/login`, `/signup`, `/auth/...`, `/forgot-password`, `/reset-password`) and invitations (`/invite/...`). Its root opens `/app`. |
| `link.selestial.io` | `LINK_ORIGIN` | The link pages sent in texts (`/c`). Nothing else. |
| `admin.selestial.io` | `ADMIN_ORIGIN` | The Selestial staff console (`/staff`): Operations, requests, trust records, companies, staff. No sales pages. Its root opens `/staff`. |
| `hq.selestial.io` | `HQ_ORIGIN` | HQ: Selestial running its own business. Sales (`/sales`) and product news (`/releases`) today; its own dashboard and agents later ([HQ](../hq/00-architecture.md)). Staff only. Its root opens `/sales`. |
| `docs.selestial.io` | `DOCS_ORIGIN` | The documentation: `/using-selestial`, `/developers`, `/walkthroughs`, `/changelog`, the Markdown copies (`<page>.md`), its own `/llms.txt` (the docs index) and `/llms-full.txt`. Its root opens `/using-selestial`. Indexable. Until the setting exists the same paths are served on whichever host is asked (docs/docs-hub/00-architecture.md). |
| `updates.selestial.io` | none needed (`UPDATES_ORIGIN` to change it) | What changed in Selestial, week by week, and nothing else. Its root shows `/updates`, and `/2026-12-28` the week that began that Monday. Any page of the main site asked for here opens the updates instead. In production it is `updates.` in front of the public site's name; a preview keeps the page at `/updates` ([release notes](../releases/00-runbook.md)) |
| `status.selestial.io` | `STATUS_ORIGIN` | Whether Selestial is working right now, and nothing else (`/status`). Any other page asked for here leads back to it. Not indexed ([the status page](../operations/06-heartbeat.md)). |

Each setting holds an origin, such as `https://app.selestial.io`. Host names are never written in the
code.

## Rules

1. **A page is served on one host.** On another configured host it redirects to the right one, or is
   not found. The link host and the unbuilt hosts never redirect into the workspace.
   - **The HQ host** serves only the sections in `HQ_PREFIXES`, and uses the same sign-in as the staff host.
   - **The staff host** serves only `/staff`. Sign-in stays on the workspace host: a signed-out staff
     member is sent to `app.selestial.io/login?next=/staff/...` and comes back after signing in. A company
     workspace opened in an Admin Support Session (`/app?support=...`) opens on the workspace host, with
     the session kept in the query and then in that tab only (docs/operations/03-support-sessions.md).
2. **Nothing is enforced for a host until its setting exists.** With no settings, no response
   changes. With only some set, a page whose own host is not set yet is served where it is.
3. **A host no setting names can reach every route,** except the documentation once `DOCS_ORIGIN` is
   set: a docs page asked for there opens on the docs host, so the docs have one address. That covers
   localhost, preview deployments, `beta.selestial.io`, production `*.vercel.app` addresses and old
   domains such as `app.renuvo.io` and `renuvo.vercel.app`. Previews have no `DOCS_ORIGIN`, so they
   still serve the docs themselves.
4. **Only page loads are redirected.** A form post to the wrong host is refused, not replayed.
   Redirects are temporary (307) so a mistake in a setting is not remembered by browsers.
5. **Search engines and AI crawlers:** `robots.txt` (`src/lib/seo/crawlers.ts`) opens the public, docs,
   access and partners hosts to search and AI search crawlers, keeps every crawler out of private paths
   (the workspace, staff, sign-in, private links, the API, webhooks) whatever its name, and sets training
   crawlers separately (`AI_TRAINING_CRAWLERS`, off by default). Every other host, every preview and the
   presenter demo answer `Disallow: /`. Other configured hosts, hosts no setting names (once
   `NEXT_PUBLIC_SITE_ORIGIN` is set) and every non-production deployment also send `X-Robots-Tag: noindex`.
   The canonical link and `sitemap.xml` use the public origin; the sitemap lists published guides at the
   docs origin and `/founding` at the access origin. robots.txt is a request, never the protection:
   sign-in and signed links are. `/llms.txt` is served on the public host (a summary of the site) and on
   the docs host (the docs index); other hosts redirect it to the public host. See
   docs/website/02-search-visibility.md.
6. **Served on every host:** `robots.txt`, the icon, `/.well-known`, Clerk's proxy path, and the tutorial
   videos under `/tutorials` (the workspace and the docs play the same files).

## To turn it on

Add the settings in Vercel for the Production environment, then redeploy. `LINK_ORIGIN` must have the
same value on the Convex deployment, where texted links are built.

`HQ_ORIGIN` goes on both too, and only after `https://hq.selestial.io` answers: from then on every other host sends
`/sales` there, so setting it before the DNS record exists would send staff to an address that doesn't open.

## Not settled

- `accounts.selestial.io`, `auth.selestial.io` and `mail.selestial.io` are attached to the Vercel
  project but are expected to belong to Clerk and the email provider. Nothing here names them, so
  today they show the whole app like any unnamed host.
- Whether the old `renuvo` domains stay attached.
- Coming back to the staff host after signing in on the workspace host relies on the sign-in service
  sharing a session across `selestial.io` subdomains. Not yet checked in production.
- `CLERK_SECRET_KEY` is not in the Vercel project's settings, so the proxy's server-side session check
  does not run there; the staff console and the workspace send signed-out people to sign-in from the
  browser instead. Every read and write is still checked by Convex.
- Redirects can become permanent (308) once the map has run in production without changes.
