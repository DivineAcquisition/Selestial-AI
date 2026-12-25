# Public website refresh: what changed

Companion to `00-refresh-audit.md`. Central message: Selestial gives cleaning company owners operational
leverage through AI agents that carry work forward within the standards they set.

## The hero since December 25, 2026

"Grow your cleaning company. Your AI team runs the office." over one evening on one street, which shows the claim.
Jo's text goes up to Dispatch, Dispatch asks Priya, she accepts, and the owner's email arrives while dinner is on the
table. Near white in the brand's violets, at the Owner's request. Drawn for the page (`evening-street.tsx`), played once by `src/app/evening.css`, complete and still under reduced
motion and without JavaScript. Words and times are `HERO` and `HERO_JOB` in `content.ts`, and match the walkthrough and
the phone screens below. The first item under "Page order" and the hero notes under "Premium pass" describe earlier heroes.

The same town runs through the site (`town-art.tsx`): the street and a passing van in every public footer, docs, partners and campaign pages included, a phone, an arriving cleaner, a key
rack, a doorstep and the closing washing line on the homepage, a kitchen table on `/book-a-call`, and a stretch of the
street beside the sign-in form. "Page not found" is an empty plot at number 404. The homepage, sign-in and that page have no dark sections. Decorative, and still under reduced motion.

Since December 25 the agents have their own drawings: one line each, on `/agents`, on every agent page and in the homepage's
"One text. Three jobs." chapter ([threads](../design-system/06-threads.md)).

## Page order (home)

1. Hero: "Run your cleaning business without carrying every role yourself." Primary CTA "Find the right
   setup" (note: "Book a call with our team.") to `/book-a-call`; secondary "Watch the agents work" to
   `#see-it-work`. The picture shows Handled / Working / Needs you records, labelled as fictional examples.
2. Demo (`#see-it-work`): seven scripted situations (new inquiry, cleaner cancels, unfinished
   application, reschedule, missing evidence, fill open capacity, win back a customer). Each shows what
   came in, the business information used (expandable evidence chips), the steps, handoffs, owner
   decisions and the resulting record. Play, pause, replay, previous and next step; tabs with arrow keys,
   Home and End. Autoplays once in view, pauses offscreen, never autoplays under reduced motion, and is
   drawn complete on the server so it reads without JavaScript. Height stays fixed while playing.
3. Departments (`#agents`): Growth (Marketing, Sales, Retention), Operations (Dispatch, Quality, Care),
   Team (Recruiter) as tabs. Each agent shows availability, what it handles, what stays with the owner,
   what it needs and which connections it uses; a short handoff flow per department.
4. Coordination (`#how-it-works`): one complaint routed Care → Quality → Retention → Dispatch → Retention.
5. Control (`#control`): four actions with four outcomes (proceeds, waits, stays with you, escalated),
   a permission dial that refuses levels above an action's ceiling, review / change instructions / take
   over / pause, and the person-only decisions as the permission catalog words them. Replaces the
   philosophy section (old `#philosophy` and `#problem` links land on nearby anchors).
6. Platform (`#platform`): grouped by owner task with progressive disclosure. Location is described as
   check-in and check-out only, never continuous and never proof of work.
7. Integrations (`#connections`) from the shared catalog, with what Selestial can do, which agents use
   it, what stays in the original tool and its limits; then setup (`#setup`): "How does Selestial get
   ready for my business?" in the product's five stages, with migration and custom work scoped apart.
8. Pricing (`#pricing`) derived from billing config: Operate, the approved $199-for-12-months offer for
   the first 25 companies (no counter, no countdown), included agents, Quality as the early-user bonus.
9. Trust section, owner FAQ (`#faq`), final CTA.

## Premium pass (banner, hero, dark section)

- Announcement bar above the header on every public page: the approved early-user price from the billing
  catalog, a link to pricing and a close button. Closing it is remembered in the browser; an inline script
  hides it before the first paint, so it never flashes back. No counter, no deadline.
- Hero label above the headline: the early-user bonus agent (Quality), linking to its page.
- Hero picture: the "Needs you" record plays once when in view (the owner picks "Offer 10%", the record
  shows what Sales did), with a Replay control; it stays still under reduced motion and reads without
  JavaScript.
- "Works with" strip: live integrations with their own logos, by name. Not presented as customers.
- A faint dot grid and a soft brand glow behind the hero; the final call to action is the page's one dark
  section, in Deep Plum, with the brand button unchanged.
- Considered and left out: testimonials or "trusted by" logos (none exist yet), live counters, marquee
  banners, glass effects throughout.

## Source of truth

- Agent availability and plan lines: `src/lib/marketing/catalog.ts`, from `convex/lib/billing/catalog.ts`.
  Agent pages, departments, pricing, nav badges and the footer all read it.
- Permissions: `convex/lib/permissionCatalog.ts` (examples, dial ceilings, scenario steps, person-only).
- Integrations: `src/lib/app/integrations.ts` plus the server's `BUILT` list.
- Demo script: `src/lib/marketing/scenarios.ts`; controls are the pure reducer in `demo-state.ts`.

## Navigation and footer

Agents (by department) · Platform · Integrations · Resources (Using Selestial, Walkthroughs, Developers,
What's new, Help, Contact) · Pricing · Sign in · Book a call. Docs links are plain anchors so the docs-host
redirect keeps working. No URLs were removed. The footer states availability on its own line, apart from
the fictional-example note.

## Preserved

- Buttons: the `gradient` variant with `ctaShape` (`h-12! rounded-[8px]! before:rounded-[7px]!`), its inset
  highlight, border and states, unchanged in `chrome.tsx`; the nav CTA keeps its existing style.
- Palette: #6838ef, #5126c7, #eee8ff, #f8f9fc, #fff, Deep Plum #211a35, neutral text tokens. Lavender is
  used for selected states; green, amber and red only for status; one dark surface (the API sample).
- Typography, logo, booked-call route, `data-cta-position` markers, consent-gated trackers. The Schedule
  conversion still fires only on the booking confirmation page.

## Tests added or rewritten

- `src/lib/marketing/content.test.ts`: availability vs billing, plan lines, agent names, no "four agents",
  pricing from the catalog, no counters, control actions and ceilings, person-only wording.
- `src/lib/marketing/integrations-page.test.ts`: catalog coverage, live = built, logos, featured
  integrations real and live, no two-way-sync claims, stated limits.
- `src/components/marketing/scenario-demo.test.tsx`: seven scenarios, permissions exist, owner steps,
  reducer controls, demo isolation (no backend imports or requests; only agent-page links rendered).
- `src/lib/marketing/nav.test.tsx`: menus, every nav and footer link resolves to a route, home section or
  docs path, CTA destination and markers, no click-time conversion events.

## Claims withheld

See "Requires verification" in `00-refresh-audit.md`: the $199 checkout against the Autumn sandbox,
Stripe Connect test payments, QuickBooks sync, credit amounts, messaging prices, outcome metrics,
continuous location. None is claimed.

## External dependencies and follow-ups

- Quo's official logo (pending from Quo; a plain glyph shows until then).
- `PLANS.operate.positioning` in the billing catalog still says "four AI agents" (not public; billing owner).
- `src/lib/founding/content.ts` still says "Four agents your founding plan includes" (founding offer,
  outside this refresh).
- `/using-selestial/get-help` is a published docs guide; it lives in the docs store, not in this repository.
