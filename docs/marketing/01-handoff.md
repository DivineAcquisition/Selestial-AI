# Marketing agent: handoff

December 5, 2026. Branch `claude/blissful-goodall-ll37im`. How it is built: `docs/marketing/00-architecture.md`.

**Where it stands.** All six phases are built and pass every automated check: typechecks, lint, the full test suite
and the production build. Every provider in those tests is a fake. **No live Google Ads, Meta or Keyword Planner
call has been made**, and Meta's access needs approvals Selestial doesn't have yet. The code being there doesn't make
it production-ready: the activation steps at the end still have to happen.

**What holds everywhere.** Marketing prepares the work, and a person approves it. Since the Owner's decision of
December 18, 2026 (`docs/marketing/02-execution.md`), Marketing may publish approved posts to accounts the company
connected, and may create, turn on, pause and re-budget approved Google Search campaigns. Each is its own permission in
Agent Controls (publishing starts on Ask me first, spending on Off), and spending also needs the Owner's ad-spend
authorization. Connected reporting still only reads. `convex/marketingBoundaries.test.ts` fails the build if any
Marketing code other than `convex/marketingExecution.ts` reaches a write path, if a worker skips the claim, or if
anything builds a Meta campaign or budget.

## 1. What each phase did

| Phase | Commit | What it did |
|---|---|---|
| 1. Audit and architecture | `72272f8` | Checked what exists, where it is reused and what is missing; agent boundaries; the Owner's decisions; the starting playbook; measurement rules. `docs/marketing/00-architecture.md`. |
| 2. The Marketing agent's backend | `88bb555` | Marketing became a backend agent, on Operate and Expand. Marketing Setup with claims a person confirms. Campaigns as versioned drafts with 7 stages and code checks: claims, prices, discount limits, service area. Approval by Owners and Managers. Launch packages per channel. Launch records (the person's ids). Drafting and monthly content plans run as visible runs and are billed as `campaign_generation` (10 credits, rate card `2026-12a`). UTM and click-id capture on booking pages. Exact tracking-code matching from inquiry to revenue. Handoffs to other agents as records. Chat tools. |
| 3. Campaigns and creative | `72f03e5` | Growth › Marketing navigation (Overview, Campaigns, Creative Studio, Results, Marketing Setup) and the old routes redirected. The campaign builder: stage list, editable stages, run trace, versions, approval, launch package, launch record. Creative Studio's content plan, assets approved for ads, and real versus generated labels. Results and Setup screens. |
| 4. Read-only reporting | `cf5ff52` | Google Ads results as a read job (two GAQL `SELECT`s per account). Meta: connect with `ads_read` only; reads are GET Insights calls signed with `appsecret_proof`. Results CSV import and manual entry, with priority rules per day. Platform status kept apart from Selestial's state. |
| 5. Learning and coordination | `99076e6` | A Monday review per company (rules, no model, free). Suggested questions for Sales or Dispatch that a person sends. Lessons from reviewed campaigns feed the next draft. Results read every 6 hours. Research: own records, Google reviews, research briefs, Ad Library observations (longevity only), a GET-only website check, Keyword Planner ideas, owner files. Meta lead CSVs become Sales inquiries. |
| 6. Verification | this commit | The full checks, a visual check with screenshots, and fixes from it: a hidden table label made the campaign page scroll sideways on phones; repeated or awkward labels. Automatic reviews and reads now respect Agent permissions. This handoff. |

## 2. Routes, functions and tools

**Screens** (`src/app/(product)/app/agents/marketing/`)

| Route | What it is |
|---|---|
| `/app/agents/marketing` | Overview: opportunities from the records, campaign counts, reviews waiting, this month's posts, what Marketing has been doing |
| `/app/agents/marketing/campaigns` | Campaigns; `?view=offers` lists campaign offers |
| `/app/agents/marketing/campaigns/[campaignId]` | The builder. `?stage=` takes `goal`, `audience`, `offer`, `channel`, `creative`, `tracking`, `review`, `launch`, `results` or `versions` |
| `/app/agents/marketing/content-creative` | Creative Studio: assets, generation, the content plan |
| `/app/agents/marketing/results` | Campaign results; `?view=sources` (where customers come from); `?view=connections` (Google Ads, Meta, lead import) |
| `/app/agents/marketing/playbook` | Marketing Setup, claims, research, the starting playbook |
| `/app/agents/marketing/promotions` | Redirects to `campaigns?view=offers` |
| `/app/agents/marketing/lead-sources` | Redirects to `results?view=sources` |
| `/app/agents/marketing/playbook` | Redirects to `setup` |
| `/app/agents/marketing/performance` | Redirects to `results` |

**Backend** (Convex modules)

| Module | Public functions |
|---|---|
| `marketing.ts` | `setup`, `saveSetup`, `confirmClaim`, `removeClaim`, `overview`, `campaigns`, `campaign`, `createCampaign`, `rename`, `saveStage`, `submitForReview`, `approve`, `requestChanges`, `markLaunched`, `markEnded`, `archive`, `restore`, `duplicate`, `restoreVersion`, `handOff`, `handoffs` |
| `marketingWork.ts` | `startDraft`, `startPlan`, `cancelRun`, `run` |
| `marketingContent.ts` | `plan`, `saveItem`, `approveItem`, `markPosted`, `setItemState`, `setAssetAdUse` |
| `marketingResults.ts` | `results`, `enterResults`, `removeResult`, `importResults`, `reported`, `connections`, `readNow` |
| `marketingMeta.ts` | `startConnect`, `pending`, `confirmConnect`, `cancelConnect`, `chooseAccount`, `disconnect` (Owner only) |
| `marketingReviews.ts` | `reviewNow`, `decideReview`, `handOffFromReview` |
| `marketingResearch.ts` | `list`, `gatherOwnRecords`, `gatherReviews`, `adoptBrief`, `addObservation`, `uploadUrl`, `addUpload`, `remove`, `startSiteCheck`, `startKeywordIdeas` |
| `marketingLeads.ts` | `importLeads` |
| `marketingSetupCheck.ts` | `run` (internal: an operator runs it from the Convex dashboard) |

- **Scheduled:** `marketingReviews.readSweep` every 6 hours. `marketingReviews.weeklySweep` Mondays at 14:23 UTC.
- **HTTP:** `GET /oauth/meta/callback`.
- **Google job kinds**, both reads in the job runner: `marketing_results` and `marketing_keywords`.

**Chat tools in a Marketing conversation:**

- `marketing_overview`, `marketing_campaign` and `marketing_results`;
- `start_marketing_campaign`, `draft_marketing_campaign` and `plan_marketing_content`, each with a confirm preview;
- `marketing_hand_off`;
- the existing `request_creative` and `google_ads_results`.

`launch_campaign` and the older `draft_google_ads_campaign` answer "unavailable".

## 3. Campaign types

| | Values |
|---|---|
| Goals (the company chooses) | more booked cleanings, more recurring customers, fill open dates, grow in a new area, win commercial or office accounts, win short-term rental hosts, promote one service |
| Kinds of work | recurring residential, one-time or deep residential, move-in and move-out, commercial, office, short-term rental turnovers |
| Offers | dollar amount off the first clean, recurring-plan discount, free add-on, no discount (fast quote or published price). Each is checked against published prices and the company's discount limits. |
| Organic channels (content plan) | Facebook, Instagram, Google Business Profile, Nextdoor, TikTok, LinkedIn |

| Channel | Launch package | Results |
|---|---|---|
| Meta, instant lead form | Copy-ready fields, form questions, manifest JSON, a step-by-step guide | Meta read (once approved), CSV, by hand; leads by CSV into Sales |
| Meta, to the quote or booking page | Copy-ready fields with tracked URLs, manifest JSON, guide | Meta read (once approved), CSV, by hand; bookings matched by tracking code |
| Google Search | Copy-ready fields, a Google Ads Editor CSV, manifest JSON, guide | Google Ads read job, CSV, by hand |
| Google Local Services Ads | A guide (profile, categories, budget are set by the person in LSA) | By hand or CSV only |
| Organic posts | The content plan in Creative Studio; each post is marked posted by the person | Bookings and inquiries matched by tracking code |

## 4. Integration config

| Setting (Convex environment) | Needed for | Notes |
|---|---|---|
| `BILLING_RATE_CARD=2026-12a` | Charging campaign drafts and content plans | Without it, `campaign_generation` has no price and drafting is refused. |
| `MARKETING_MODEL=claude` | The drafting writer | Anything else means no writer, and drafting says so without charging. `mock` is for tests only. |
| `ANTHROPIC_API_KEY` | The writer | Already used by Chat. |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Google Ads results and keyword ideas | Uses the company's existing Google connection (Settings › Integrations) and a confirmed ad account. |
| `META_APP_ID`, `META_APP_SECRET` | Meta connect and reads | The deployment's Meta app (already set on production). It needs Facebook Login for Business and the Marketing API. Without an app, the Meta card says it isn't available, and CSV and hand entry work. |
| `META_MARKETING_APP_ID`, `META_MARKETING_APP_SECRET` | Optional | A separate Meta app for Marketing. When either is set, Marketing uses this pair only and ignores `META_APP_ID`. |
| `META_MARKETING_GRAPH_VERSION` | Optional | Defaults to `v27.0`. |
| `MAILBOX_TOKEN_KEY` | Sealing Meta tokens | Already used for mailbox tokens. |
| `CONVEX_SITE_URL`, `APP_ORIGIN` | The Meta redirect, and the return to the app | Register `${CONVEX_SITE_URL}/oauth/meta/callback` as a Valid OAuth Redirect URI in the Meta app. |

## 5. Permissions and provider approvals

**In Selestial**

- **Roles.** Owners and Managers edit setup, approve, record launches, import results and leads, run research and
  decide reviews. Office reads everything and changes nothing. Only an Owner connects or disconnects Meta. Google
  Ads uses the existing Google connection, which only an Owner manages.
- **Agent permissions.** Six `marketing.*` actions, all internal and on by default. Switching off:
  - `marketing.draft_campaign` or `marketing.draft_content_plan` stops Chat from drafting;
  - `marketing.review_results` stops the Monday review;
  - `marketing.read_results` stops the six-hourly read and the first read after a launch is recorded.
  "Review now" and "Read results now" are a person's own request and still work. Pausing Marketing stops all
  agent work; people can still edit, approve and record launches.

**At the providers.** None of these is in place, as far as this work could check.

- **Meta:**
  - App Review for `ads_read` with Advanced Access, so it can read other businesses' ad accounts;
  - Business Verification of Selestial's Meta business.
  Until both are granted, connecting fails, and the CSV or hand entry path is used. Receiving leads straight from Meta came
  later and has its own permissions and switch: `04-meta-ads.md` and `meta-ads-operator-setup.md`.
- **Google Ads:**
  - the Google Cloud project behind `GOOGLE_CLIENT_ID` needs **Explorer access or above** for real accounts, and Basic or
    Standard for Keyword Planner. When Google refuses, the screen says so.
  - The `adwords` OAuth scope can't be limited to reading, and it is a sensitive scope in Google's OAuth
    verification. If the existing Google connection's verification doesn't already cover it, that has to be done.
    Owners are advised to connect a Google user with **Read only** access to the ad account.
- **Meta Ad Library:** none. The API doesn't return US commercial ads, so it isn't called.

## 6. Tests and visual checks

All mocked, none live. Fakes stand in for Google Ads, Meta Graph, Keyword Planner, websites and the writer.
A network guard (`tests/networkGuard.ts`) stops any test from reaching the internet.

| Check | Result on this commit |
|---|---|
| `npx tsc --noEmit -p convex/tsconfig.json` and `-p tsconfig.json` | Clean |
| `npx eslint` (whole repository) | 0 errors. 17 warnings, all in files outside Marketing. |
| `npx vitest run` | 319 files passed, 2 skipped; 3,043 tests passed, 25 skipped (the skipped include the screenshot renders, which run only with `MARKETING_SNAPSHOT_DIR`). |
| `next build` (without the deploy key, so nothing was deployed) | Built. Every Marketing route is listed. |

Marketing's own tests:

- `convex/marketing.test.ts`: the workspace and the mocked writer.
- `convex/marketingResults.test.ts`: reporting against fake Google and Meta.
- `convex/marketingLearning.test.ts`: reviews, handoffs, research and lead import.
- `convex/marketingBoundaries.test.ts`: the boundaries (replaced `marketingReadOnly.test.ts`).
- `convex/marketingExecution.test.ts` and `convex/lib/marketing/execution.rules.test.ts`: publishing, paid steps and the ad-spend authorization, against fake providers.
- `convex/lib/marketing/*.test.ts`: the pure rules.
- `src/components/app/marketing/marketing.test.tsx`: the screens, including that rendering makes no change.
- `src/lib/app/navigation.test.ts`: the navigation and redirects.

**Screenshots.** `docs/screenshots/marketing/` has 10 screens at desktop (1280) and phone (390) widths.

- **How they are made.** The real components, drawn with the app's own stylesheet. Data comes from fixtures and
  from what the test backend answered with fake providers.
- **What they leave out.** They show the screens outside the signed-in shell, so there is no sidebar or top bar.
- **The browser check.** Run in a browser, it also fails when a screen is wider than the phone.
- **Making them again.** The commands are at the top of `tests/visual/marketing.mjs`.

**Live checks so far.**

- **Google Ads API version:** from this work's sandbox, without credentials, `v26` answers 401 (it's served and
  wants a signed-in user) and `v19` answers 404 (sunset). This is the only live provider answer so far.
- **Meta:** not reachable from that sandbox, because its network doesn't allow `graph.facebook.com`.
- **The production settings** can't be read from that sandbox either: its deploy key is for the development
  deployment.

**The setup check.** `marketingSetupCheck:run` is an internal function. Run it on production from the Convex
dashboard: Functions, `marketingSetupCheck:run`, Run, with no arguments. It reports:

- which settings are set, without returning a secret;
- whether drafts can run and be charged;
- whether Meta accepts Selestial's app id and secret on the Graph version in use (read with the app's own token);
- the redirect URI to register;
- whether the Google Ads API version answers.

It reads no company's records and no ad account.

**Not done.**

- No signed-in browser run against a real backend: there is no development sign-in key here.
- No campaign was launched, nothing was spent or posted, and no real prospect was contacted.

## 7. Limitations

- **Live providers are unverified.** The Google Ads API (v26 queries), Meta Graph (v27.0) and Keyword Planner have
  only been tested against fakes.
- **Local Services Ads results are entered by hand or by file.** No LSA reporting is read.
- **Keyword ideas cover the whole United States.** A smaller area needs Google's location ids, which aren't mapped
  from ZIP codes yet.
- **Ad Library entries are what a person saw.** They show how long an ad has run, not whether it works.
- **The website check visits only public `https` addresses by name.** A domain name that resolves to a private
  address isn't detected here; it relies on Convex's own network rules.
- **Meta leads come in by CSV** (or straight from Meta, once `meta-ads-operator-setup.md` is done). No permission to text or email is assumed, so Sales handles each lead under its own
  consent rules.
- **Matching is exact by tracking code.** A booking without the code isn't credited, by design, so some real results
  show up only under "where customers come from".
- **Weekly reviews need data to judge.** They wait for 7 days and $100 of spend or 100 clicks. Cost per booked job
  waits 14 more days.
- **The phone layout is long.** On a phone, the campaign builder lists its stages above the open stage, so results
  start below the stage list.

## 8. Decisions to confirm

- **Creative Studio moved to Operate**, with Marketing, by the decision that Marketing is on Operate and Expand. To
  undo it, set `creative_studio.plans` back to `["expand"]` in `convex/lib/billing/catalog.ts`.
- **Operate's description still says "four AI agents".** With Marketing it has more. The pricing text wasn't
  changed here, because it is a claim on public pages.

## 9. Production activation

1. Review and merge the branch. The backend deploys with the site on a merge to `main`.
2. **Run the setup check** on production (above) and fix anything it reports. Settings are read under the exact
   names in section 4. It names the Meta pair it used.
3. **Schema.** The new tables and indexes are additive. Nothing needs migrating.
4. **Credits.** Set `BILLING_RATE_CARD=2026-12a` on the production deployment. Confirm the rate appears in
   Settings › Billing.
5. **The writer.** Set `MARKETING_MODEL=claude`. On a test company, draft a campaign: check that the run shows its
   steps, the draft fills only empty stages, and 10 credits are charged once.
6. **Google Ads.**
   - Confirm the Google Cloud project's access level on its Google Ads API Overview page, and that `GOOGLE_ADS_DEVELOPER_TOKEN` is set.
   - Connect a test company's Google Ads with a **Read only** user and confirm the ad account.
   - Record a launch with a real campaign id, press "Read results now", and compare the days against Google Ads.
   - Ask for keyword ideas.
   - Check Google Ads' change history: it should show no changes made by Selestial.
7. **Meta.**
   - In the Meta app behind `META_APP_ID`, add Facebook Login for Business and the Marketing API.
   - Register the redirect URI.
   - Complete Business Verification, and App Review for `ads_read` (Advanced Access).
   - Then connect a test business, read one campaign, and compare with Ads Manager.
   - Until then, use the CSV and hand entry paths, which work today.
8. **Cron jobs.** Check them in the Convex dashboard: the six-hourly read and the Monday review.
9. **Pricing text.** Update Operate's description and the pricing page to include Marketing, if that is wanted.
10. **The first real campaign.** The Owner launches it in Meta or Google, records the ids, and checks that a
   booking with its tracking code shows under the campaign's matched results.
