# Marketing agent: what it is built on

**Philosophy.** Marketing creates demand the company can profitably serve. **Marketing prepares the work; a person
approves it.** Since the Owner's decision of December 18, 2026, Marketing may also publish approved posts and run
approved Google Search campaigns, only where the company connected an account, as Agent Controls allow, and, for
spending, only inside the Owner's ad-spend authorization (`docs/marketing/02-execution.md`). Connected ad reporting is
still read-only and asks for no more access than reading needs. Sections below that say Selestial never publishes or
launches describe the system before that decision.

The agent lives in `convex/marketing.ts`, `convex/marketingWork.ts`, `convex/marketingResults.ts`,
`convex/marketingMeta.ts` and `convex/lib/marketing/`. The screens are under `/app/agents/marketing`.
Selestial's own advertising (the `/ai-team` campaign, `docs/marketing/meta-conversions.md`,
`convex/lib/attribution`, `convex/acquisition*.ts`) is a different thing. It measures how cleaning companies find
Selestial. It is never read or written by the Marketing agent, and the agent's records are never read by it.

Eight distinctions hold everywhere, in the data and on the screens:

| Not the same | How it is kept apart |
|---|---|
| A plan and a launch | A campaign is `approved` in Selestial. It becomes `launched` only when a person says they launched it in Meta or Google and gives the ids. Selestial launches only through the approved and authorized path in `02-execution.md` and `07-launch.md`. An ad platform campaign id belongs to one campaign of a company: recording one another campaign already has is refused. |
| Selestial's status and the platform's | `state` (draft, in review, approved, launched, ended, archived) is Selestial's. `platform` (not connected, not found, active, paused, ended, with when and from where) is only what Meta or Google last reported. Neither is inferred from the other. |
| What a platform reports and what Selestial matched | Spend, impressions, clicks and platform conversions are "reported by Meta/Google". Inquiries, bookings, completed jobs and revenue are "matched in Selestial" from the company's own records. The two columns are never added together. |
| A record and a guess | A booking is credited to a campaign only when the booking's own attribution names the campaign's tracking code. There is no fuzzy matching, and nothing is credited twice. |
| Real work and generated media | Real job photos and generated images are separate kinds of asset. Generated media is labelled generated everywhere. It is never used as before-and-after evidence. |
| A claim and a verified fact | A claim (insured, bonded, a guarantee, a rating, years in business) is used only when the company confirmed it in Marketing Setup. Code checks every draft. An unverified claim blocks approval until it is removed or confirmed. The same check runs again, against the claims confirmed at that moment, when a launch is recorded (`markLaunched`, for a version not yet recorded as launched) and when a post is marked posted (`markPosted`): a claim removed since approval refuses it until the campaign or post is edited and approved again. |
| Longevity and performance | An ad that has run for months in the Meta Ad Library has kept running. That is all it shows. It is labelled that way and never called a winner. |
| Selestial's experience and the company's evidence | The starting playbook (below) is what has worked for Selestial's customers. It is labelled as that, and it gives way to the company's own results as soon as there are enough. |

## Phase 1 audit: what exists

Checked against `main` at `4cd5df4` on December 5, 2026.

### Implemented and reused

| Shared system | What it does today | How Marketing uses it |
|---|---|---|
| Creative Studio (`convex/creative.ts`, `src/components/app/creative/studio.tsx`) | Library, upload, compose from real job photos (with the customer's marketing permission), generation jobs (image, edit, video), archive, chat artifact selection | Reused and expanded: an Assets view (approved for ads, real or generated, archived, version history) and a Content Plan view. Generation and its allowance are unchanged. |
| Services (`lib/services/store.ts` `publishedCatalog`) | Published services with prices, durations and kinds | Read to prefill setup, choose a campaign's service and keep offers inside published prices |
| Business settings (`lib/settings/business.ts`) | Service areas (ZIPs), radii, hours | Read to prefill the audience area. A ZIP outside the service area is refused. Business settings record no cities, so an audience city is compared only with the cities in Marketing's Playbook (Where you work), by name before any comma, ignoring case: one not among them is a warning, never a block. With no cities there, nothing is said. |
| Capacity (`lib/sales/capacity.ts` `checkCapacity`, `nearbyDays`) | Whether crews are free for a span | Read for opportunity cards. Nothing is held. |
| Sales intake (`lib/sales/intake.ts` `fileInquiry`) and opportunities | One opportunity per inquiry, with its source and campaign, deduplicated by key | Meta lead CSV rows become inquiries through `fileInquiry`. No second pipeline exists. |
| Booking pages (`convex/bookingPublic.ts`, `lib/booking/handoff.ts`) | A booking session records source, medium, campaign, referrer and landing, then the job it became | Extended to keep `utm_term`, `utm_content` and one click id (gclid, gbraid, wbraid or fbclid). Read to match bookings to campaigns. |
| Research briefs (`convex/servicesResearch.ts`) | Billed web research with labeled findings and sources | Read and attached to campaigns as evidence. Not duplicated. |
| Google reviews (`googleBusiness`, Retention) | Reviews read from the company's Google Business Profile | Read as research: the rating and themes in customers' own words |
| Google Ads (`convex/googleAds.ts`, `lib/google/ads.ts`) | OAuth, ad account choice, a 30-day results snapshot, lead forms and Local Services leads, **and** draft → paused campaign → activate | Read paths only, through a new read-only job (`marketing_results`). The write paths stay where they are, **walled off from Marketing by a test**. |
| AI billing (`openExecution`, `reserveExecution`, `finishExecution`) | Release, plan, price and spending controls checked; credits held, then charged for completed work | One campaign draft or one content plan is one `campaign_generation` unit |
| Agent controls, permissions, pause | Per-action levels, ceilings, pause | Six `marketing.*` actions, all internal (nothing reaches an outsider) |
| Chat (`convex/chat.ts`, `lib/chat/tools.ts`) | Tools by kind, confirm previews bound by hash, conversation origins, artifacts | A Marketing conversation (`origin: marketing`) with Marketing's tools, billed as Marketing's work |
| Notices (`lib/activation/notices.ts` `noticeInApp`) | One in-app notice per event and person | Draft ready, draft failed, review needs a decision, connection lost |
| Events (`lib/events`) | Append-only log | Every change to a campaign, version, result import and connection |

### Missing wiring (built in this work)

- **Marketing is not an agent in the backend.** `lib/statuses.ts` `AGENTS` has no `marketing`. Its navigation entry
  has `backendAgent: null`. `RELEASED.marketing` is `false`. Its plan list is Expand only, which is not on sale.
- **Credits.** `campaign_generation` has no rate on any production card and is marked unavailable.
- **Navigation.** Five of six tabs are `planned` with no page. Only Content & Creative is live.
- **Attribution.** Booking pages drop `utm_term`, `utm_content` and click ids. Nothing ties a booking to a campaign.

### Placeholders

- `/app/agents/marketing` shows the coming-soon page (`src/lib/app/coming-soon.ts`).
- The Chat tool `launch_campaign` is `unavailable` and says no ad platform is connected.
- `PLANS.expand.summary` says Marketing "joins it when released".

### Present but unverified

- **Google Ads API.** Read and write calls use v26. No live account was used in this work. The `adwords` OAuth
  scope cannot be narrowed to read-only, so read-only is enforced by Selestial's code and by recommending the
  Owner grant Selestial a Google user with **Read only** account access.
- **KeywordPlanIdeaService** needs the Google Cloud project at Basic or Standard access. A project at Test or
  Explorer level can't call it for real accounts.
- **Meta Marketing API.** The new reader (`ads_read`, Insights) is written to Graph v27.0 and tested against a
  fake. `ads_read` for other businesses' accounts needs Meta App Review (Advanced Access) and Business
  Verification. Until both are granted, connecting will fail, and the manual results path is used.
- **Meta Ad Library API.** It returns commercial ads only when they were delivered in the EU or UK. US cleaning
  ads are visible on the Ad Library website and not through the API. US cleaning companies are not among the cases
  it can serve, so no API reader was built: Owners record what they saw on the website as observations (Phase 5).

## Ownership between agents

| Agent | Owns in a marketing matter |
|---|---|
| **Marketing** | Campaign goals, audience, offer, message, channel plan, creative, tracking codes, launch packages, the organic content plan, research and results reviews. |
| **Sales** | Every inquiry and lead from the moment it arrives: replies, quotes, follow-ups, bookings. Marketing's leads are Sales's opportunities. |
| **Dispatch** | Whether there is capacity to serve the demand. Marketing reads capacity and asks Dispatch before promising dates. |
| **Retention** | Existing and past customers: reactivation offers, review requests, recurring continuity. A "win back" campaign is handed to Retention. |
| **Quality / Care** | Service problems a campaign surfaces, and what customers ask. Marketing hands those over and does not answer customers. |
| **Recruiter** | Hiring. When a campaign would need more cleaners than the company has, Marketing says so and hands it over. |

**A handoff is a record.** `marketingHandoffs` names the campaign, the receiving agent, what is asked, the
evidence, and the status: open, acknowledged, done or declined, with what came back. Marketing never writes to
another agent's records.

## The Owner's decisions (December 5, 2026)

| Question | Decision |
|---|---|
| Plans | Marketing is on **Operate and Expand**. Creative Studio is on both too, because it is Marketing's work. |
| Credits | A new rate card, `2026-12a`: the `2026-11d` rates unchanged, plus `campaign_generation` at **10 credits** (one campaign's content, or one month's content plan). Put in force by setting `BILLING_RATE_CARD=2026-12a`. |
| Google write code | Kept, walled off from Marketing, and enforced by a test. Superseded on December 18, 2026: reached only through `marketingExecution.ts` (see 02-execution.md). |
| Meta | The reader is built (unverified), with a manual and CSV fallback that works today. Leads, feedback and paid campaigns are separate and off by default: `04-meta-ads.md`. |
| Research | Reuse research briefs. Use the company's own records. Use Meta Ad Library longevity, clearly labeled. Use Google keyword ideas, Google reviews, a website and booking-page check, and Owner uploads. |
| Approval | Owners and Managers approve campaigns and content. Office can read. |
| Tracking | Capture UTM parameters and click ids on booking pages and intake. |
| A winning ad | Lowest cost per booked job. With too few bookings, lowest cost per qualified lead. |

## Starting playbook: Selestial's experience, not this company's evidence

Before a company has results of its own, drafts start from what the Owner of Selestial reported has worked across
cleaning companies. The screens label it as Selestial's experience:

- **Channels:** Meta instant lead forms; Meta ads sent to a quote or booking page; Google Local Services Ads.
- **Offers:** a dollar amount off the first clean; a recurring-plan discount; a free add-on; no discount, with a fast
  quote or a published price.
- **Creative:** real before-and-after photos from the company's own jobs; the owner or team on video; problem to relief.
- **Services:** recurring residential; deep or one-time cleans; move-in and move-out.

Every offer is checked against the published price and the company's own discount limits. Before-and-after
creative must use real job photos with the customer's marketing permission. It is never generated.

## Measurement

**Tracking code.** Each campaign gets a code like `sel-k3f9q2`, used as `utm_campaign`. The launch package builds
every destination URL with `utm_source`, `utm_medium`, `utm_campaign` and `utm_content`.

**What is matched.** A booking session, an inquiry or a lead import whose own campaign field equals a campaign's
code (ignoring case) belongs to that campaign. Then: inquiries → qualified (reached a quote) → booked (a job or
booking) → completed → revenue (completed job prices) → recurring plans started. Each record has one
attribution, so it counts once.

**What is reported.** Spend, impressions, clicks and platform-counted leads, by day, from Google (read job), Meta
(read job), a manual entry or a CSV. One row per campaign, source and day. A newer read replaces the same day.

**Cost per booked job** = reported spend ÷ matched bookings. **Cost per qualified lead** = reported spend ÷ matched
qualified inquiries. When the spend or the bookings are missing, the screen says so and shows nothing.

**Too early to tell.** A campaign is not judged until it has run 7 days and has either $100 of reported spend or
100 clicks. Cost per booked job waits another 14 days, because bookings lag clicks.

## Reported results: how they get in (Phase 4)

Every path below is read-only. None of them creates, edits, pauses, starts or budgets anything in an ad account.

| Path | Channels | How |
|---|---|---|
| Google Ads read job | Google Search | The company's existing Google Ads connection (Settings › Integrations) and a confirmed ad account. A `marketing_results` job (a read in `convex/googleWork.ts`) runs two GAQL queries per ad account: daily `cost_micros`, impressions, clicks and conversions, and each campaign's status. Only the campaign ids recorded at launch are put in the query, digits only. |
| Meta read | Meta instant lead forms, Meta to a booking page | The Owner connects Meta in Results › Connections. Selestial asks for `ads_read` and nothing else. Meta's answer waits, sealed, until the signed-in Owner who started confirms the Meta person and picks the ad account (15 minutes). Reads are `GET` Insights calls (`time_increment=1`) and a status lookup, each signed with `appsecret_proof`. |
| A results file | Any, including Local Services Ads | A CSV exported from Ads Manager or Google Ads, for one campaign. Only dates and numbers are kept. Rows that can't be read, `%` columns and future days are listed as problems, not guessed. 512 KB and 1,000 rows at most. |
| By hand | Any, including Local Services Ads and organic posts | A day's spend, impressions, clicks and the platform's lead count, from what the person saw. |

One row is kept per campaign, source and day. For the same day, the platform's own report counts first, then an
import, then a hand entry (`lib/marketing/funnel.ts` `dailyRows`). What Google or Meta reported can't be removed by
hand; it is read again. A platform row is credited only to the campaign whose recorded id it carries.

When a read fails because the platform no longer accepts the access or refuses it (Meta without App Review, for
example), the connection is marked as needing the Owner and each campaign's platform status says why. Reading is
queued on request ("Read now", at most once per 15 minutes), after a Meta connection is confirmed, and when a
launch is recorded while that platform is connected.

## Learning and coordination (Phase 5)

**Weekly review.** Every Monday (a cron at 14:23 UTC, `marketingReviews.weeklySweep`), each company with launched
campaigns gets one `weekly_review` run, shown with its steps like any other run. Each launched campaign is measured
(`funnel.measure`) and given a verdict by rules (`review.ts weeklyVerdict`): keep, improve, stop, or too early. No model
is used and nothing is charged. A too-early campaign is not stored. One review per campaign per week; a review a
person already decided is never rewritten. The company gets one in-app notice for the week, only when at least one
campaign was judged, and it says nothing was changed in the ad accounts. "Review now" on a campaign's Results tab
runs the same rules on request. Managers and Owners mark a review read or set it aside; Office reads.

**Suggested handoffs.** A review can carry a question for another agent (`lib/marketing/learning.ts suggestHandoff`):

- Sales, when at least 5 inquiries came in and fewer than 3 in 10 reached a quote;
- Dispatch, when at least 3 jobs were booked and 2 or fewer of the next 10 days have room for another 3-hour visit.

A person sends it with "Ask Sales" or "Ask Dispatch". It goes through the existing handoff record and task, once.
Nothing is sent automatically.

**Lessons for the next draft.** Decided and open reviews with a verdict of keep, improve or stop become one line per
campaign (`lessons`): its channel, its offer, its cost per booked job or what it spent with nothing qualified, and
the verdict. The writer receives them as "Your past campaigns", basis `record`, ahead of other research.

**Results read on a schedule.** Every 6 hours (`marketingReviews.readSweep`), each company with launched campaigns
has its reads queued, the same way "Read now" queues them. With nothing connected, nothing is called.

**Research Marketing can use** (Marketing Setup › Research). Every finding carries a basis label. Outside material is
stored with `untrusted: true`: the writer receives it as quoted data, never as instructions or as a claim the
company can make.

| Source | What it records | Basis | Outside material |
|---|---|---|---|
| Your records | Completed visits, recurring plans and revenue in the last 90 days, by service and postal code; inquiries and booking-page visits by source | record | No |
| Google reviews | The count and average of reviews already read for the company, and a few customers' words | record, customer_words | Yes |
| Research briefs | A ready brief is adopted once. Web findings stay web; an AI inference becomes an estimate, labelled "Inferred, not found" | web, estimate | Yes |
| Meta Ad Library | What a person saw: advertiser, what the ad showed, its offer, and how long it had run | observed | Yes |
| Website check | The company's own page: title, headline, description, phone setup, tap to call, booking-page link, whether a redirect drops tracking codes, and whether a Meta Pixel or Google tag is present | observed | Yes |
| Keyword ideas | Google Keyword Planner: monthly searches, competition and top-of-page bids | estimate | Yes |
| A file | An Owner's PNG, JPEG, WebP, PDF, text or CSV file (10 MB at most). Marketing reads only the person's note, not the file | owner | Yes |

- **Ad Library is observations only.** Meta's Ad Library API does not return ordinary commercial ads shown in the
  US: it covers political and issue ads, and commercial ads delivered in the EU or UK. So a person records what they saw. The finding
  states how long the ad had run when they saw it and says that longevity only shows someone kept paying for it, not
  that it works. Only `facebook.com/ads/library` links are kept.
- **Keyword ideas** are a `marketing_keywords` Google job, a read in the job runner, through the company's connected
  Google Ads account. They cover the whole United States, not the company's area, and the screen says so. Keyword
  Planner needs the Google Cloud project at Basic or Standard access. When Google refuses, the run fails and says that.
- **The website check** is one GET per hop on a public `https` address: no IP addresses, no credentials in the URL,
  port 443 only, no internal names. Redirects are followed by hand, at most 4, and each is checked the same way.
  At most 512 KB of the page is read, as text. It runs as a `research` run with visible steps.
- **Uploads** are taken only when they were uploaded in the last two hours and no record keeps them
  (`lib/uploads.ts freshUpload`), so one company can't claim another's file by its id. A file of the wrong type is
  thrown away.
- 20 research actions per company per day.

**Meta lead files for Sales.** Meta instant-form leads are imported from the CSV a person downloads from Meta. Selestial
can also receive them from Meta itself, behind its own switch and sign-in (`04-meta-ads.md`); both use the same key, so a lead
that comes both ways is one inquiry. Each lead becomes one
inquiry through `fileInquiry` (dedupe key `meta-lead:<id>`), with the form's answers in the inquiry text. It is
matched to a campaign by its own Meta campaign id, as recorded at launch, and counted for that campaign by its
tracking code. That holds when the file is imported from a campaign's page too: the campaign it was imported from
takes only the leads with no campaign id, or an id no launched campaign of the company has.
The file records no permission to text or email anyone, and none is created. Sales handles each lead under its own
settings. 512 KB and 500 rows at most.

## Background work and its bounds

| Work | Trigger | Bound |
|---|---|---|
| Campaign draft / content plan (`marketingRuns`) | A person asks, or Chat with the person's approval | One open run per campaign. 20 runs per company per day. 10 credits each, charged only when the draft is saved. |
| Results read (Google, Meta) | Every 6 hours for launched campaigns with ids, and on request | 50 campaigns per company. The last 30 days. Read-only calls only. The scheduled read stops when `marketing.read_results` is switched off. |
| Weekly review (`marketingReviews`) | A Monday cron, and "Review now" | Stops when `marketing.review_results` is switched off. Launched campaigns only, 50 per company. Free (rules, no model). One review per campaign per week; one notice per company per week. |
| Research | A person asks | 20 per company per day. Free: own records, reviews, site check and keyword ideas use no model. A site check waits 10 seconds per hop at most. |

## Where to look

- Schema: `convex/lib/marketing/schema.ts`; words and stage shapes: `convex/lib/marketing/spec.ts`
- Setup, Overview, campaigns, versions, approval, launch records, handoffs: `convex/marketing.ts`
- Drafting (campaign drafts and content plans, billed as `campaign_generation`): `convex/marketingWork.ts`, started by `convex/lib/marketing/runs.ts`, written by `convex/lib/marketing/drafter.ts` (`MARKETING_MODEL=claude` or `mock`)
- Content plan and ad use of Creative Studio assets: `convex/marketingContent.ts`
- Rules: `convex/lib/marketing/` (`stages.ts`, `claims.ts`, `launch.ts`, `funnel.ts`, `opportunities.ts`, `review.ts`, `campaigns.ts`, `records.ts`, `access.ts`)
- Chat: `convex/lib/chat/marketingTools.ts`. `launch_campaign` and the older `draft_google_ads_campaign` answer "unavailable".
- Campaign touches: `noteTouch` (`convex/lib/marketing/records.ts`), called from `bookingPublic.start` and `fileInquiry`
- Read-only reporting: `convex/marketingResults.ts` (manual entry, CSV import, read queueing, storing), `convex/marketingMeta.ts` (Meta connect, confirm, read), `convex/lib/marketing/googleReports.ts`, `convex/lib/marketing/meta.ts`, `convex/lib/marketing/csv.ts`, and the `marketing_results` executor in `convex/googleExecutors.ts`
- Screens: Results › Connections (`src/components/app/marketing/connections.tsx`) and a campaign's Results tab (`reported.tsx`)
- Reviews, the weekly sweeps and handoffs from a review: `convex/marketingReviews.ts`, rules in `convex/lib/marketing/learning.ts`
- Research: `convex/marketingResearch.ts`, `convex/lib/marketing/siteCheck.ts`, and the `marketing_keywords` executor in `convex/googleExecutors.ts`
- Meta lead files: `convex/marketingLeads.ts`, `convex/lib/marketing/leads.ts`
- Screens: a campaign's reviews (`reviews.tsx`), research in Marketing Setup (`research.tsx`), lead import (`leads.tsx`)
- Publishing, paid steps and the ad-spend authorization: `docs/marketing/02-execution.md`, `convex/marketingExecution.ts`, `convex/marketingSpend.ts`, `convex/marketingPublishing.ts`, `convex/lib/marketing/execution.ts`
- The boundaries around write code: `convex/marketingBoundaries.test.ts`
- Visual check and screenshots: `tests/visual/marketing.mjs`, `docs/screenshots/marketing/`
- What was delivered, what is unverified and how to switch it on: `docs/marketing/01-handoff.md`
- Tests: `convex/marketing.test.ts` (workspace, mocked writer), `convex/lib/marketing/marketing.test.ts` (pure rules), `convex/marketingResults.test.ts` and `convex/lib/marketing/reporting.test.ts` (reporting against fake Google and Meta; mocked, not live), `convex/marketingLearning.test.ts` and `convex/lib/marketing/learningRules.test.ts` (reviews, research, lead files; fake sites and fake Google; mocked, not live)
