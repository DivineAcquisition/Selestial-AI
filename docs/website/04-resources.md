# The free resources (/resources)

Free tools and guides for cleaning company owners, so someone with a problem and no idea what Selestial is can find us in
search, get it solved, and leave with something useful whether or not they sign up.

**Status, December 26, 2026:** R0 to R6 published. R7 built as a draft, waiting for a lawyer.

## Pages

| | Address | The question it answers | You leave with | Agent | State |
|---|---|---|---|---|---|
| R0 | `/resources` | What can I use for free? | Every tool, by job | – | Built |
| R1 | `/resources/house-cleaning-price-calculator` | How much should I charge to clean a house? | A price from your own costs, every line shown | Sales | Built |
| R2 | `/resources/cleaning-checklists` | What should be on a house cleaning checklist? | Four lists to tick, copy or print, each task with a finish line | Quality | Built |
| R3 | `/resources/cleaner-call-out-plan` | A cleaner called out. What do I do first? | Six steps and seven texts to copy | Dispatch | Built |
| R4 | `/resources/commercial-cleaning-bid-calculator` | How do I bid a commercial job? | A monthly price from your own hours, and a site visit list | Sales | Built |
| R5 | `/resources/cleaner-interview-questions` | What should I ask a cleaner? | Eight questions, a scorecard, and what to leave out | Recruiter | Built |
| R6 | `/resources/cleaning-quote-follow-up` | How do I follow up a quote? | Four texts with their days, and answers to push-back | Sales | Built |
| R7 | `/resources/cleaning-service-agreement` | What goes in a cleaning service agreement? | A plain-English agreement to fill in, regular or one-time | Retention | Built as a draft. Doesn't open on the live site until a lawyer has reviewed the exact text and the Owner confirms it |

## What searchers see today

Read on December 26, 2026 with a web search and by opening the pages. No keyword tool was available, so there are **no
search volumes here**, and result order varies by person and place.

| Page | Strongest pages found | What they miss | What ours adds |
|---|---|---|---|
| R1 | Jobber, ZenMaid, Housecall Pro and Connecteam calculators | Jobber and Connecteam start from an average or a set rate per room. Housecall Pro's asks for a name, phone and email first. ZenMaid's is strong but long: three steps and dozens of boxes | Ten boxes, your own costs only, drive time and today's price included, no email, and what today's price really leaves you |
| R2 | Jobber's templates, Hostfully's 242-point rental list, Angi and Care.com for tenants | They list tasks. Few say what done looks like, or what isn't included | A finish line for every task, the "not included" line, photo marks, one page to print |
| R3 | A few articles about cold season and shift cover; mostly podcasts and pages for customers | Nothing found gave an owner an order of work and the texts to send | The order, the deadlines and the words |
| R4 | Connecteam and Janitorial Manager calculators; guides from Jobber, Housecall Pro and ISSA | Prices per square foot from other people's sites; a profit added on top of cost and called margin | Hours first, a month averaged over the year, your own rate per square foot, and a site visit list |
| R5 | Jobber, Indeed and Workable question lists | Long lists that ask how people feel about cleaning. One suggests asking about allergies before an offer | Eight situations, what to listen for, a scorecard to print, and what not to ask with what to ask instead |
| R6 | Housecall Pro and Jobber follow-up guides | Mostly emails, no dates, little on when to stop | Texts, on real dates, answers to the four things people say back, and a clear stop |

The addresses in the brief matched what people type, so none was changed.

## How it's built

- **Words:** `src/lib/resources/content.ts` holds every page's title, answer, mistakes, questions and sources. A page is
  `published` or `draft`. A draft is `noindex` and is in no link, sitemap or llms.txt.
- **Calculator:** `src/lib/resources/price.ts` reads the boxes and calls `pricing()` in `convex/lib/chat/pricing.ts`, the
  same function the product's calculator uses. There is one set of formulas.
- **Checklists:** `src/lib/resources/checklists.ts` takes the tasks, photo marks and exclusions from the product's own
  starting services (`convex/lib/services/templates.ts`) on the server and adds what "done" looks like.
- **Plan:** `src/lib/resources/call-out.ts`.
- **Bid:** `src/lib/resources/bid.ts`, one month through the same `pricing()`. "Continue this bid in Selestial" sends the
  numbers only when pressed (docs/commercial/02-getting-started.md).
- **Interview:** `src/lib/resources/interview.ts`. Every question passes the product's fair-hiring check
  (`convex/lib/recruiter/fairness.ts`) in a test.
- **Follow-up:** `src/lib/resources/follow-up.ts`. The first two reminders are the product's own starting days, held by a test.
- **Look:** `src/components/resources/`. Each page is on its agent's own colors (design-system/07-agent-panels.md). The
  drawings are the tool's answer: a house built from the price's parts, rooms that light up as they're finished, a gap
  being covered.
- **Search:** `PUBLIC_PAGES` (section "resources"), `resourceGraph`, llms.txt, a share image per page.

- **Agreement:** the words are the product's own clauses (`convex/lib/agreements/clauses.ts`), untouched, so one legal review
  covers both. `src/lib/resources/agreement-text.ts` chooses which clauses and takes a fingerprint of every word.

### Publishing the agreement

1. A lawyer reads the exact text. Changes go into the product's clause library, which changes the page and the fingerprint.
2. The Owner confirms the review. Record it in `LEGAL_REVIEW`: the day, who reviewed it as a role, and the fingerprint.
3. Set the page's `status` to `published`. A test fails if the review is missing or the words changed after it.

## Rules for these pages

1. The page is worth the visit even if the person never signs up. No email wall, ever.
2. The answer comes first, on the first phone screen.
3. No market price, average, wage, result, customer or expert that we made up. Example numbers say they're examples.
4. An outside fact links an official source, with the day it was read. Change `checkedOn` only after reading it all again.
5. What Selestial does is taken from what a released agent does today.
6. Few and good: no city pages, no near-copies for other keywords.
7. Nothing a visitor types is sent, stored, logged or put in the address.

## Sources

| Used for | Source | Checked |
|---|---|---|
| Employer share: 6.2% and 1.45% | https://www.irs.gov/taxtopics/tc751 | December 26, 2026 |
| Federal unemployment tax, first $7,000 | https://www.irs.gov/taxtopics/tc759 | December 26, 2026 |
| Travel between jobs is hours worked | https://www.dol.gov/agencies/whd/fact-sheets/22a-flsa-travel-time | December 26, 2026 |
| Disinfectant stays visibly wet | https://www.epa.gov/pesticide-registration/selected-epa-registered-disinfectants | December 26, 2026 |
| Clean before you disinfect | https://www.cdc.gov/hygiene/about/when-and-how-to-clean-and-disinfect-your-home.html | December 26, 2026 |
| Three-day right to cancel a sale made at home | https://www.govinfo.gov/content/pkg/CFR-2024-title16-vol1/xml/CFR-2024-title16-vol1-part429.xml | December 26, 2026 |
| Electronic signatures count | https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap96-subchapI-sec7001.htm | December 26, 2026 |
| Never mix products | https://www.cdc.gov/hygiene/about/cleaning-and-disinfecting-with-bleach.html | December 26, 2026 |
| No federal paid sick leave | https://www.dol.gov/general/topic/workhours/sickleave | December 26, 2026 |
| Can’t ask about disability before an offer; can ask to describe or show a task | https://www.eeoc.gov/employers/small-business/4-what-cant-i-ask-when-hiring | December 26, 2026 |
| Keep questions to what shows someone is qualified | https://www.eeoc.gov/prohibited-employment-policiespractices | December 26, 2026 |
| 10 business days to stop marketing email | https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap103-sec7704.htm | December 26, 2026 |
| FAQ results ended May 7, 2026 | https://developers.google.com/search/updates | December 26, 2026 |
| Scaled content abuse | https://developers.google.com/search/docs/essentials/spam-policies | December 26, 2026 |

## Measuring

Works today, with the consent rules already in place: page views on these addresses, and Selestial's own count of visits
from search, which now has a "Free resources" section.

**Four counts, approved by the Owner on December 26, 2026** (`src/lib/resources/analytics.ts`). They run only for visitors who
accept analytics. Fixed words only, never anything typed:

| Event | When | Carries |
|---|---|---|
| `resource_used` | First time a tool is used in a visit | which resource |
| `resource_copied` | A copy button works | which resource |
| `resource_printed` | A print button is pressed | which resource |
| `resource_product_link` | The agent link or the main button is pressed | which resource, which link |

**Before launch, write down:** indexed pages, impressions, clicks and average position in Search Console for the last 28
days; sign-ups in the same 28 days; which AI assistants mention Selestial for the three questions above.

**Then look at 30, 60 and 90 days:** pages indexed, impressions, clicks, the real queries, tool use, sign-ups that started
here. A page people see and don't click gets a better title. A page nobody uses after 90 days is improved, merged or
removed. Nothing here promises a ranking.

## For the Owner to do after launch

1. **Google Search Console:** go to search.google.com/search-console, Add property, Domain, `selestial.io`. Copy the TXT
   record it shows into the domain's DNS, then press Verify.
2. **Sitemap:** in Search Console, Sitemaps, enter `https://www.selestial.io/sitemap.xml`, Submit.
3. **Bing:** go to bing.com/webmasters, Import from Google Search Console, then check Sitemaps shows the same address.
4. **New pages:** in Search Console, paste each of the four addresses in the top box, Enter, Request indexing.

None of these has been seen done.

## Ledger

| Date | Decision or difference | Why |
|---|---|---|
| Dec 26 | Built from the head of the art branch (#431), not `ef57b351` | It uses the agent portraits and colors that branch settled |
| Dec 26 | The brief says the footer's Resources column links only to docs; the header has a Resources menu too. The hub is in both, once each | A menu named Resources without them would be odd |
| Dec 26 | Prices round up to the next $5 | Rounding never eats the margin; the page says so |
| Dec 26 | `priceCheck()` was taken out of `pricing()` into its own function | So "what does today's price leave" is the same formula too |
| Dec 26 | The checklist pages use the product's scopes as they are, short, with finish lines | One list for the site and the product; a list a crew will read |
| Dec 26 | Questions are on the page with no FAQ markup | Google no longer shows it |
| Dec 26 | `SearchAction`, ratings, reviews and a named author are left out | None would be true |
| Dec 26 | The travel rule links Fact Sheet #22A, not #22 | #22 no longer carries it; checked by opening both |
| Dec 26 | Four counts added after the Owner said yes | The brief asked for the list to be seen first |
| Dec 26 | The follow-up law cited is the statute itself, not the FTC's guide | The FTC's site refused our checks, so its page couldn't be opened and read; the statute could |
| Dec 26 | The text message rules aren't described, only that they exist | They changed in 2026 and no official page could be opened here |
| Dec 26 | An agent's page shows every resource it owns | Sales now has three |
| Dec 26 | The agreement leaves out automatic renewal, deposits and late fees | Their rules differ most by state; the lawyer can say how to add them |
| Dec 26 | A draft doesn't open on the live site at all, only on previews | Stronger than noindex: unreviewed legal wording shouldn't be reachable |
