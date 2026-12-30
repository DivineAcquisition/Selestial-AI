# The Dispatch and Recruiter pages, and one set of public facts

Written December 30, 2026, from the visibility audit of the same day and this repository at `0ce27825`.

## What the audit found

Read from the live site on December 30, 2026 with plain GETs, and compared with the code.

| Checked | Result |
|---|---|
| `/`, `/pricing`, `/agents`, both agent pages, both guides, three comparisons, one docs guide | 200, no redirect, `index, follow`, no `X-Robots-Tag`, one canonical to itself, one H1, the text and links in the HTML |
| `selestial.io` | 308 to `www.selestial.io` |
| `robots.txt` | Search and assistant crawlers read public pages; training crawlers are kept out; private paths are closed to all |
| `sitemap.xml` | 85 addresses, every audited page among them. `access.selestial.io/recruiter` isn't listed |
| Plan facts | `/pricing` and `/` sold Launch with Sales, Dispatch and Recruiter. Agent pages, comparisons and llms.txt said Operate only |
| Permission names | Two sets: "Ask me first" and the others on most pages, "Propose, Execute and report, Execute" in the security claim and on the standalone Recruiter page |
| Agent page titles and headings | The agent's name only: "Dispatch", "Recruiter" |

**Search engines and assistants can read the pages.** Nothing technical in the code or the responses explains why
Selestial is missing from answers, and this audit doesn't claim to know why. An earlier search tool that couldn't fetch
the pages directly got them here with an ordinary GET, so that failure was the tool's.

**Why the plan facts disagreed.** Which plans are on sale is a staff release setting in the backend. The pricing page and
homepage cards read it. Everything else read a constant in the code, which still says Operate only.

## What changed

| Page | Title before | Title now | H1 before | H1 now |
|---|---|---|---|---|
| `/agents/dispatch` | Dispatch · AI agent for cleaning companies · Selestial | Cleaner call-out coverage and dispatch software · Selestial | Dispatch | Find a replacement when a cleaner calls out |
| `/agents/recruiter` | Recruiter · AI agent for cleaning companies · Selestial | Cleaner hiring and onboarding software · Selestial | Recruiter | Screen cleaner applicants and schedule interviews |

- `agent-pages.ts` has optional `heading` and `intro`, and a `search` title and description. The short name still names the
  agent in navigation, cards, breadcrumbs and labels. Other agents keep their titles and headings.
- `agent-answers.ts` holds the text both pages answer with: a call-out told to both endings, and hiring step by step.
  It is in the HTML, so it reads without JavaScript.
- `src/lib/pricing/sale.ts` gives every page the plans the pricing page shows. Agent pages, `/agents`, the homepage's team
  rows, comparisons, llms.txt and the footer use it. With the backend unreachable they fall back to the code default.
- The docs guides' plan labels and prices come from the billing catalog (`convex/lib/docs/plans.ts`).
- Comparisons answer seven owner questions, each linked to the page it was read on, and say what Selestial doesn't do.

## Where each line comes from

Checked in the code on December 30, 2026. `agent-answers.test.tsx` fails if a default here changes.

| The page says | Code |
|---|---|
| Who can be asked: ready, skills, ZIP code, hours, time off, overlaps, travel time, pay | `convex/lib/dispatch/eligibility.ts` `assess` |
| Usual cleaner, then prior visits, then the lighter day; other weights if chosen | `eligibility.ts` `settled`, `otherwise`; `policy.ts` `ranking: "familiar"` |
| 20 minutes for cover, 5 minutes to 4 hours | `policy.ts` `backupOfferWindowMinutes` |
| Cover offers wait for a yes at first | `permissionCatalog.ts` `dispatch.run_backup_coverage`, `initialLevel` |
| Accept from a link, checked again, first one gets it | `src/components/cleaner/offer-page.tsx`, `convex/lib/dispatch/assignmentState.ts` |
| Nobody accepts: a decision for a person, still scheduled, nobody asked twice | `convex/lib/dispatch/workflow.ts` `unresolvedWords`, `settleCoverage` |
| No message to the customer from Dispatch | No such action in `permissionCatalog.ts`; Care drafts one only under an owner's own rule |
| Texting needs an approved Selestial number or Quo | `convex/lib/messaging/policy.ts`, `convex/lib/quo/route.ts` |
| Intake: apply page, Gmail inbox, by hand | `convex/applyPublic.ts`, `convex/lib/recruiter/boundary.ts`, `convex/applications.ts` |
| Two reminders, two and five days after the link; the interview reminder a day before | `convex/lib/recruiter/settings.ts` |
| Offers always wait for approval | `permissionCatalog.ts` `recruiter.send_offer` ceiling |
| Only cleaners the owner marked ready get offers | `convex/lib/recruiter/handoff.ts`, `eligibility.ts` |

Taken out because the product doesn't do it: "filled before they become a customer's problem", pay above a limit coming
to you, screening on documents, distance deciding who is asked first by default, one tap to accept, and an email the
minute a cleaner accepts (that report is one recap a day).

Left out because it isn't proven: reading Indeed or ZipRecruiter emails. The code has patterns for them, marked as never
checked against real mail.

## Decisions, and what needs another system

1. **"The first agentic AI platform for cleaning companies"** on the homepage stays: the Owner's decision of December 25,
   confirmed December 30, 2026. Change it in `HERO.pill` if it stops being true.
2. **Terms, security and privacy pages** still use the old permission names. They are dated legal versions, so changing them
   means publishing a new version.
3. **The security claim on the homepage** is a record in the backend once it has been seeded. This change fixes the words a new
   record starts with. The live one is edited in Staff › Trust (`permissions-per-action`).
4. **The standalone Recruiter offer** (`access.selestial.io/recruiter`): the Owner set the paid price at $69 a month on December
   30, 2026. The page states it in the cost answer while Recruiter Free is the offer, and as the headline price once the free
   places are gone. Live Autumn has to match (docs/billing/09-catalog-process.md, "Next run"). The film on the page still says
   $49 aloud. Whether to list the page in the sitemap is still the Owner's call.
5. **Old titles for `app.selestial.io`** stay in search results because that host's robots.txt keeps crawlers from fetching
   the pages, so they never see the `noindex` on them. The quick fix is a removal request in Search Console and Bing
   Webmaster Tools. Opening `/forgot-password` and `/login` to crawlers so they can read the `noindex` is the lasting one.
6. **NovaraCleaning** is named under "Used by" without saying it is the founder's company.
7. **Guides that still say "Operate"** for importing records, editing services, booking forms and Google Ads lead forms were
   not changed: whether Launch has each one wasn't checked.
8. **Index status** needs the verified owner: URL Inspection in Search Console and Bing for the pages below.

## Releasing it

1. Merge. The production build pushes the backend first, then the site. The new tables and functions are additions, so the
   previous site keeps working in between.
2. Check `/agents/dispatch`, `/agents/recruiter`, `/compare/bookingkoala` and `/llms.txt` name Launch and Operate. If they
   say Operate only, the site couldn't read the backend; pages are rebuilt every five minutes.
3. In HQ › Sales › Search, import the Baseline CSV. It should preview 12 new rows and none unreadable. Mark the twelve
   Perplexity and Claude tests as not completed (sign-in wall).
4. Edit the security claim in Staff › Trust.

**Rolling back.** Revert the merge commit, or promote the previous deployment in Vercel. Recorded tests stay in `aiTests`
and `aiTestChanges`, which nothing else reads. Keep both tables in the schema if the site is reverted after anyone has
recorded a test, or the backend push will refuse to drop them.

## Pages to recheck after a release

`https://www.selestial.io/`, `/pricing`, `/agents`, `/agents/dispatch`, `/agents/recruiter`, `/compare/bookingkoala`,
`/compare/jobber`, `/compare/housecall-pro`, `/resources/cleaner-call-out-plan`,
`/resources/cleaner-interview-questions`, `/llms.txt`, and on `docs.selestial.io`:
`/using-selestial/dispatch-agent`, `/using-selestial/recruiter-agent`, `/using-selestial/manage-subscription`.

For each: status, title, H1, canonical, plan names, prices, trial and permission names. A build can't show a ranking, an
index entry or a recommendation; those only come from a later round.
