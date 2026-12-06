# Public website refresh: audit and claim inventory

Audited December 6, 2026 on `claude/selestial-website-refresh-l4wfzf` (same tree as `main` at `e1b7936`).
The deployed homepage (www.selestial.io, fetched through the Vercel connector) matched this source.
The docs host (docs.selestial.io) serves Using Selestial, Walkthroughs, Changelog, Developers and the
Get help page publicly.

## Earlier findings, re-checked

| Finding (commit e1b7936) | Still true before this refresh? | Source of truth |
|---|---|---|
| Hero and homepage agent grid describe four agents | Yes (`HERO`, `AGENTS`, `AGENTS_SECTION` "Four responsibilities") | `convex/lib/departments.ts`: seven agents built |
| Agent pages describe seven agents | Yes | `src/lib/marketing/agent-pages.ts` |
| Pricing: six included agents plus early-user Quality | Yes, and correct | `AGENT_CATALOG`, `EARLY_BONUS_AGENTS` in `convex/lib/billing/catalog.ts` |
| Homepage integration list narrower than the catalog | Yes: no Square, HighLevel, Local Services Ads, Jobber or Housecall Pro; lists ZipRecruiter and Google Maps, which are not in the catalog | `src/lib/app/integrations.ts`, `BUILT` in `convex/lib/integrations.ts` |
| Scripted demo, coordination map, ticker, autonomy dial, approval example, animated frames exist | Yes | `src/components/marketing/*` |
| Documentation routes exist but are hard to find | Yes: only "Developer API" in the footer | `src/lib/hosts.ts` `DOCS_PREFIXES` |
| Footer says "in development" while agents are described as working | Yes (`FOOTER.note`) | |
| Demo quote has a fixed expiry date | Yes: `VALID_UNTIL` = December 2, 2026, now in the past | `live-demo.tsx` |
| "Get early access" buttons open the booked-call page | Yes (`/book-a-call`; the iClosed scheduler since December 6, 2026, previously a GoHighLevel calendar) | `BOOK_CALL_PATH`, `ICLOSED.scheduler`, `book-call-calendar.tsx` |

Also stale: `/agents` metadata ("Marketing, Quality and Care are coming"), the `/agents` index line
"Included in the Selestial plan" under Quality, the mobile menu's "One plan with four working agents",
the autonomy labels (site: Propose / Execute and report / Execute; app: Ask me first / Act and notify me /
Act automatically), and `PLANS.operate.positioning` in the billing catalog ("four AI agents"; not shown
on the public site, so it is left for the billing owner).

## Inventory

**Keep**
- Brand tokens, logo, Inter Display headings, the `gradient` button (8px radius, 48px marketing height,
  inset highlight, border, hover, pressed, focus and disabled states) and the nav's `icon-gradient` CTA.
- `/book-a-call` as the primary conversion path, the GoHighLevel calendar, `data-cta-position`
  markers and the existing consent-gated trackers. The pricing card's existing "Sign up" path.
- The approval example (hold to approve), the per-action permission idea, `QuotePreview` and
  `BookingChecklist` as real product components inside the demo, the "Example" labelling.
- Agent pages, the integrations page (already catalog-backed), trust section, legal and security links.

**Improve**
- Hero: outcome-led headline for cleaning company owners; a CTA that says it books a call.
- Demo: from three chat transcripts to seven scenarios with stable layout, step controls, evidence and outputs.
- Control: labels from the app (`LEVELS` in `src/components/app/screens/agent-permissions.tsx`) and
  examples from the permission catalog (`convex/lib/permissionCatalog.ts`).
- Pricing copy derived from `catalog.ts` constants instead of retyped numbers.
- Navigation: Agents, Platform, Integrations, Resources, Pricing; documentation discoverable.

**Replace**
- Four-agent grid and "loose ends" problem section → department selector with all seven agents.
- Hand-typed homepage integration groups and the four-agent hub → curated, catalog-backed explorer.
- Coordination map (four agents reacting at once) → one handoff trail where only the active step moves.
- Activity ticker and travelling border beams → removed; they competed with the demonstration.
- Long philosophy section → its strongest line kept in the control section.
- Footer "in development" note → a fictional-example disclosure only.

**Missing (added)**
- Department structure (Growth, Operations, Team) and availability per agent.
- Care, Quality and Marketing on the homepage; Inbox, Calendar, Creative Studio, cleaner links,
  checklists and photos, guided setup, imports and developer access in the platform story.
- "How does Selestial get ready for my business?" (the five setup stages in `convex/lib/setup/path.ts`).
- Resources: Using Selestial, Walkthroughs, Developers, What's new (changelog), Help and support.

**Requires verification before public promotion** (not claimed, or claimed only as the code allows)
- The $199 early-user checkout: built and tested, but not yet run against the Autumn sandbox or
  production (`docs/launch/readiness.md` §11). The approved offer stays on the page as it was; no live
  place counter is shown, because the page cannot read the eligible-place count without a new query.
- Customer card payments through Stripe Connect have not been run in test mode from Selestial
  (readiness §12). Payments are described as available to connect, never as proven at volume.
- QuickBooks: connection only; nothing is written to the books yet.
- Credit allowance amounts are not approved for publication; none is shown.
- Messaging prices: measured separately; no price is quoted on the site.
- Any customer outcome, time saving, coverage rate or booking rate: none exists, none is shown.
- Continuous location: not built. Check-in and check-out positions are taken once per action, only when
  the phone gives them (`docs/field/00-architecture.md`); the site says so.
