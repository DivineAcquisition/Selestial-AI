# Documentation hub

One documentation system with two audience views that share search, visuals and publishing:

| View | Path | Question it answers |
|---|---|---|
| Using Selestial | `/using-selestial` | How do I get this working for my business? |
| Developers | `/developers` | How do I connect to Selestial safely and reliably? |

Also `/walkthroughs` (recorded and click-through walkthroughs), `/changelog` (shipped changes, marked by
audience, with a filter; how a note gets there is in [the release notes runbook](../releases/00-runbook.md)), a Markdown copy of every page at `<page>.md`, `/llms.txt` (an index of the published pages) and
`/llms-full.txt` (every published page as Markdown in one file). All of it is readable without
signing in. In-app Help & Support (`/app/help`) stays where it is and shows the same approved pages.

## Hosts

With `DOCS_ORIGIN` set (in production, `https://docs.selestial.io`), the docs paths are served on the docs
host only: every other host, including hosts no setting names such as `beta.selestial.io`, redirects there,
and the docs host's root opens `/using-selestial`. Without it, the same paths work on any host, including localhost
(docs/foundation/02-hosts.md, `src/lib/hosts.ts`). "Open in Selestial" links go to `/app/...`; signed out,
the proxy sends the reader to `/login?next=...` and back to the same place after sign-in.

## The publication boundary

- **Allowlist.** A page exists only if it is written in `convex/lib/docs/product.ts` or
  `convex/lib/docs/developers.ts`, or is a help or setup guide listed in `TUTORIAL_COLLECTIONS`
  (`convex/lib/docs/catalog.ts`). Nothing in this repository's `docs/` folder is ever published.
- **Metadata per page** (`DocPage` in `convex/lib/docs/model.ts`): audience, collection, visibility (only
  `public` exists), default state, feature, workspace routes, availability and plans, the date and release
  it was checked against, owner, content version, and its visual.
- **States** are the tutorial states (draft, ready for review, published, needs update, retired), stored in
  `tutorialSettings` under the page id. Staff change docs pages at `/staff/docs` (`docs.setState`, needs
  `guides.edit`); help and setup guides keep their own review rules in `/staff/tutorials`. Publishing a page
  whose check is older than 180 days is refused.
- **One resolver.** `resolvePublished` decides what anyone may read. The public pages, the sidebar, the
  search index, Markdown copies, `llms.txt`, `llms-full.txt`, the sitemap, the pages' structured data, in-app Help & Support and the support assistant
  all go through it (or the same state), so withdrawing or retiring a page removes it from every one of
  them. Links to an unpublished page are dropped rather than left broken.
- **Caches.** Docs routes regenerate every 60 seconds. `docs.publication` is the only thing they read; if
  it can't be read, the route fails closed (the error page, or the last good copy during regeneration) and
  never falls back to release defaults. With no backend configured (local development), release defaults
  apply.
- **Stable URLs.** A slug never changes once published; a move adds an entry to `REDIRECTS`.

## Content rules

- Every product guide follows one structure: title and outcome, who and prerequisites, availability, a
  visual near the top, steps, what Selestial does and what stays yours, how to check it worked, common
  problems, the next step. Advanced detail is folded.
- Agent pages read their permission tables from the permission catalog (`convex/lib/docs/agents.ts`), so
  they can't drift from what the agents actually do. Each has a "Pause or stop it" section.
- Planned work is never written as available. A limited feature says its limit up front.
- Every quoted label was checked against the release named on the page (`RELEASE_CHECKED`).

## Visuals

Recorded videos appear only for guides followed in a real account, with captions on by default and a
transcript. Every other visual (click-throughs, timelines, before and after, decision guides) is drawn in
the page with fictional records (`src/lib/docs/demos.ts`), labelled "Example with fictional records", and
calls nothing: no message, charge, record change or contact. Finishing one never counts as doing the
setup; each links to the guide with the real steps. Agent workflow and permission visuals are not
examples: they are generated from the code.

## Developers

`/developers` is the Selestial API reference (invite-only v1: inquiries, applications, statuses, signed
outbound webhooks), rendered by `src/components/developers/docs.tsx` from the API's own contract
(`convex/lib/developer`, docs/developer/00-architecture.md), with its OpenAPI document at
`/developers/openapi.json`. Its section anchors are stable: Settings › Developer access links to them.

Beside it, the docs hub's own Developers pages cover what works without developer access, again only from
real contracts: the Google Ads lead-form endpoint (`/webhooks/google/leads`, exact statuses from
`convex/http.ts`), the import file formats (generated from `public/templates` and the importer's header
matching) and connected apps (generated from `src/lib/app/integrations.ts`). Examples are cURL and `fetch`;
there is no SDK. Webhooks Selestial receives from its own providers (Stripe, Telnyx, Resend, Cal, Clerk) are
never listed. Tests check that no backend address, internal path or key appears. The Owner's guides to
developer access (connecting, revoking) are help guides, shown under Using Selestial.

## Search and the assistant

- Public search runs in the browser over the published index (titles, summaries, step text) and the API
  reference's sections: no account data ever reaches it. The search box scopes to the current audience, with "Everything" one click away.
- Public readers get no AI. Signed-in people use the existing support assistant in Help & Support, which
  now searches the published Using Selestial pages as well as the help guides (`search_guides`). Its costs
  stay in the support ledger, apart from customer credits, and it still changes nothing.

## Signals

`docs.signal` counts, per day and page: helpful and not helpful, searches with no results, walkthrough
starts and completions, Open in Selestial, and "Ask in Selestial" from a guide. Only the page id is sent;
a search's words are scrubbed (`cleanQuery`: no addresses, keys, digits or long tokens; 60 characters).
Counts come only through the web server with `PUBLIC_FORM_SECRET`, limited to 120 an hour per reader (an
address hash that is never stored) and 20,000 an hour in all. The docs carry no trackers and no consent
banner. Staff see the counts, the coverage register and the no-result searches at `/staff/docs`.

## Coverage

`convex/lib/docs/coverage.ts` lists every shipped feature with its guide, visual, route, availability,
check and owner. Gaps are listed as gaps. `src/lib/docs/docs.test.ts` checks that every guide, link and
route named is real, every agent is covered, the templates match their files, and unpublishing removes a
page everywhere; `convex/docs.test.ts` checks publication, staff controls and signals.
