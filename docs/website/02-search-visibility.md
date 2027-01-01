# Search and AI search visibility

How Selestial's public pages are offered to search engines and AI assistants, how the private product is kept
out of them, and what HQ › Sales › Search measures. Written December 14, 2026; crawler names and behaviour were
checked against each operator's own documentation that day (sources at the end).

## What is public, what is not

| Host | Crawlers | Why |
|---|---|---|
| `www.selestial.io` | Search, AI search and assistant fetches: public pages. Training: per `AI_TRAINING_CRAWLERS`. | The public site. The canonical host. |
| `selestial.io` | Redirects (308) to `www` in Vercel. | One address per page. |
| `docs.selestial.io` | As `www`. | Using Selestial, Developers, Walkthroughs, Changelog. |
| `access.selestial.io` | As `www`; only `/founding` is listed in the sitemap. | The founding offer. `/ai-team` stays noindex (a campaign page). |
| `partners.selestial.io` | As `www`, plus the portal pages disallowed. | The programme page is public; the portal is signed in. |
| `app`, `admin`, `link`, `demo`, `beta`, `auth`, `status`, `*.vercel.app` | `Disallow: /` and `X-Robots-Tag: noindex`. | The product, staff, private links, the presenter demo, and addresses that duplicate the site. |
| Any preview or development deployment | `Disallow: /` and `X-Robots-Tag: noindex`. | Also behind Vercel deployment protection. |

No `developers`, `api`, `onboarding` or `admin`-style subdomains were created for this: the developer docs live at
`docs.selestial.io/developers`, and new hosts would only split the site's authority.

Private paths are disallowed for **every** crawler on every open host, whatever its name: `/app`, `/work`, `/staff`,
sign-in and sign-up, `/auth/`, password reset, `/invite`, the private link families (`/c/`, `/b/`, `/n/`, `/g/`,
`/p/`, `/apply/`, `/r/`), `/oauth/`, `/webhooks/`, `/api/`, `/demo/`, `/quickbooks/` and `/docs-export/`
(`PRIVATE_PATHS` in `src/lib/seo/crawlers.ts`). Rules are anchored so they don't catch public pages by prefix:
`/c/` blocks private links but not `/changelog` or `/cookies`; `/app$`, `/app?` and `/app/` block the workspace but
not `/apple-icon.png`.

**robots.txt is a request, never the protection.** The workspace and staff console need sign-in (Clerk, then every
Convex function checks the member or staff capability); private links are signed tokens checked on the server and
already send `X-Robots-Tag: noindex` and `Cache-Control: private` (`next.config.ts`, `src/proxy.ts`). Nothing is
opened, skipped or rate-limited differently because a request names a crawler.

## Crawler policy

`src/lib/seo/crawlers.ts` builds `robots.txt` per host and deployment (`src/app/robots.ts`); the list of crawlers is
`convex/lib/searchVisibility/crawlers.ts`, shared with the staff console and the audit.

- **Search and AI search** (allowed on public pages): Googlebot, Bingbot, DuckDuckBot, Applebot, OAI-SearchBot,
  Claude-SearchBot, PerplexityBot.
- **Fetches a person asked for** (allowed on public pages): ChatGPT-User, Claude-User, Perplexity-User, DuckAssistBot.
  OpenAI and Perplexity say robots.txt may not apply to these, which is one more reason the private areas rely on
  sign-in, not robots.txt.
- **Training** (separate, `AI_TRAINING_CRAWLERS`): GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot.
  Default: **disallowed**. Set `AI_TRAINING_CRAWLERS=allow` in Vercel's production environment to allow them on
  public pages (private paths stay blocked either way).

Each named crawler gets the same private rules as `*`: under RFC 9309 a crawler that finds a group naming it ignores
the `*` group, so a named group without the private rules would open them.

### The training decision (for the owner)

Before this change the live `robots.txt` had one `*` group, so training crawlers were allowed by default. The new
default keeps them out. What that changes, and what it doesn't:

- It does **not** affect Google Search, AI Overviews, Bing or Copilot, ChatGPT search, Claude search or Perplexity:
  those use the search crawlers above. Google-Extended and Applebot-Extended are tokens, not crawlers, and the
  operators say they don't affect search.
- It means future versions of those models learn less about Selestial from its own pages. Nobody has published
  evidence that allowing training improves how assistants recommend a product, so this isn't assumed either way.
- Pages already collected are not removed by changing it.

To keep the previous behaviour, set `AI_TRAINING_CRAWLERS=allow`. It takes effect on the next production deployment.

## Sitemap

`src/app/sitemap.ts` (`src/lib/seo/sitemap.ts`, pages in `src/lib/seo/public-pages.ts`): the public pages, the
docs homes and every published guide, each at the host that serves it. Only canonical, indexable pages that answer
200; never a private link, sign-in page, campaign page kept out of search, or redirecting address. `lastModified`
is given only from a real date (a legal document's effective date, a guide's check date), never the build time.
It regenerates every five minutes. One file is enough at this size (well under 50,000 addresses).

## llms.txt

`llms.txt` is a proposed convention, not a standard: no search engine or assistant has said it affects ranking or
citations. It is cheap, so it's offered:

- `www.selestial.io/llms.txt` (`src/lib/seo/llms.ts`): what Selestial is, who it serves, each agent and its real
  availability, plans and prices, controls and the main pages, generated from the same content the website shows. The
  plans on sale are read with the pricing page's own view (`src/lib/pricing/sale.ts`), so a plan staff open or close
  changes here too.
- `docs.selestial.io/llms.txt`: an index of every published docs page, and `/llms-full.txt`, every published page
  as Markdown in one file. Both go through the docs publication resolver, so a withdrawn page disappears from them.

They never contain customer data, prompts, agent instructions or internal settings. Other products are named only in the
comparison section.

## Structured data

JSON-LD (`src/lib/seo/structured-data.ts`, rendered with `src/components/seo/json-ld.tsx`) on the home page
(Organization, WebSite, SoftwareApplication with its offers, FAQPage), pricing (WebPage, SoftwareApplication with
each plan's price, FAQPage), each agent page (WebPage, BreadcrumbList),
the agents index, and each docs page (TechArticle, BreadcrumbList). Entities share stable ids (`<origin>/#organization`,
`#website`, `#software`).

Every value comes from what the page shows. There are no ratings, reviews, customer counts, statistics,
testimonials or certifications, because Selestial doesn't publish any. `sameAs` is left out until official social
profiles exist. Product, VideoObject and Article types weren't added: SoftwareApplication covers the product,
there's no public video page, and the changelog isn't written as articles.

## Comparison pages

`/compare` and `/compare/<product>` (Jobber, Housecall Pro and BookingKoala), from
`src/lib/marketing/compare.ts`. The Owner's decision of December 14, 2026: competitors may be named on these pages
to compare products. Elsewhere they stay named only inside the signed-in migration, and they are never presented as
integrations: each page says there is no live connection and moving over is an export and an import.

- What another product does comes only from its maker's own pages, linked on the page, as read on the date the
  pages carry (`CHECKED_ON`). No ratings, customer counts or quality claims about it. Its listed prices are given only in
  the "What does it cost?" answer, beside a link to its pricing page and with add-ons named apart from plans (the Owner's
  brief of December 30, 2026; before that, no prices at all).
- Seven owner questions (`OWNER_QUESTIONS`: hiring, job offers, call-outs, approval, messages, setup, cost) are answered
  for every product, each linking the page it was read on. "Not described on the pages we read" is as far as silence
  goes: it never means the product can't do it.
- Every page also says what Selestial doesn't do (`SELESTIAL_LIMITS`).
- What Selestial does comes from the site's own content (agents, plan price, the migration's `DATASET_INFO` and
  export guides), so a page can't say more than the rest of the site.
- Every page says where the other product may suit a company better.
- "At a glance" (`AT_A_GLANCE`) puts Selestial and all three in one short table, on `/compare` and at the top of
  each page with that product's column highlighted. A yes/no is given only where the maker's pages say so; where
  they say nothing the cell reads "Not described", and Selestial's own gaps (no phone answering today) are shown.
- Each product is shown with its own site icon (`icon`, in `public/compare`, downloaded from its maker's website
  on December 14, 2026), always with its name beside it, to identify the product. The icons are their
  trademarks: the disclosure on every page says so and that Selestial isn't affiliated or endorsed. They appear
  only on the comparison pages, never on the integrations pages (a test checks), because these products are not
  integrations. If a company asks for its icon to be removed, delete the file and its `icon` entry.
- Re-read the sources and update `CHECKED_ON` when a product changes; the sitemap dates the pages from it.
  `src/lib/marketing/compare.test.ts` holds these rules.

## Rendering

Every public page is rendered on the server: its text, headings, links, metadata and JSON-LD are in the first HTML
response. Crawlers and people get the same HTML; nothing checks the user agent. The default social image is
`src/app/opengraph-image.tsx`, and cards are `summary_large_image`.

## HQ › Sales › Search

`/sales/search` (`src/components/hq/sales/search.tsx`, `convex/searchVisibility.ts`), for staff with
`growth.read`; running an audit needs `growth.edit`; paying-company counts need `growth.finance`.

- **Crawler policy**: what this deployment's robots.txt says to each crawler, and what the live file told each one
  at the last audit (reads public pages, kept out of private ones).
- **Audit** (on request, at most one every five minutes): reads robots.txt on each host, `sitemap.xml`, `llms.txt`
  and up to 250 sitemap addresses on the same site, with plain GETs, no cookies or credentials, redirects not
  followed. Per page: status, redirect, noindex, title, description, canonical, JSON-LD that parses, an h1, and
  enough text in the HTML. Also titles used by more than one page. The last 30 audits are kept.
- **Visits from search engines and AI assistants**: counted in the proxy for real page loads on production, from
  the Referer host or the `utm_source` an assistant adds to its own links (ChatGPT adds `utm_source=chatgpt.com`).
  Stored per day, source and site section; no address, visitor, user agent or cookie is stored. The visitor's IP is
  hashed only for the rate limiter (60 an hour per visitor, 20,000 an hour in total), whose counters are deleted
  within hours. Visits that can't be attributed aren't counted, so these are floors. Google AI Overview clicks
  can't be told apart from Google results and count as Google.
- **Paying companies** whose first campaign touch names one of these sources (last 90 days).

- **AI recommendations**: what assistants answered when one of us asked them the same six buyer questions, recorded by
  hand or from a CSV ([07-ai-recommendations.md](07-ai-recommendations.md)). Kept apart from visits and paying companies.

What it can't see and never claims: what an assistant tells other people about Selestial, rankings, impressions, or verified crawler
visits. A user agent can be claimed by anyone; verifying a crawler needs reverse DNS or the operator's published IP
ranges at the edge. Search Console and Bing Webmaster Tools are where impressions and crawl stats live.

The counting needs `PUBLIC_FORM_SECRET` (already used by the public forms) in the website's production environment.

## Set up outside the code

Not done by this change, and not verified as done:

1. **Google Search Console**: verify the `selestial.io` domain property (DNS TXT), submit
   `https://www.selestial.io/sitemap.xml`, and check the URL Inspection of `/`, `/pricing` and a docs page.
2. **Bing Webmaster Tools**: import from Search Console or verify, submit the sitemap. Bing's index also feeds
   Copilot and several other assistants. Don't add `noarchive`: Bing documents that it keeps a page out of Copilot answers.
3. **IndexNow** (optional): Bing, Yandex and others accept change pings; useful later when docs change often.
4. **Vercel Firewall**: there is no custom configuration today. If bot protection or a challenge mode is turned on,
   don't add rules that let a request through because of its user agent. Use Vercel's verified-bot handling (which
   checks the operator's published addresses), and confirm afterwards that `robots.txt`, `sitemap.xml` and the
   public pages still answer 200 to Googlebot and Bingbot (Search Console's URL Inspection does this).
5. **`AI_TRAINING_CRAWLERS`**: set to `disallow` in Vercel Production on December 14, 2026 (the same as unset). Change it to `allow` to let training crawlers read public pages; it applies from the next production deployment.
6. **Vercel Web Analytics** (optional): not enabled. It would give referrer reports alongside these counts.

## Sources

- OpenAI: developers.openai.com/api/docs/bots
- Anthropic: support.claude.com/en/articles/8896518
- Perplexity: docs.perplexity.ai/guides/perplexitybot
- Google: developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers, and the Google-Extended page
- Apple: support.apple.com/en-us/119829
- DuckDuckGo: duckduckgo.com/duckduckgo-help-pages/results/duckassistbot
- Bing: blogs.bing.com/webmaster
- robots.txt: RFC 9309
