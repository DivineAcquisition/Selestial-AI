# Marketing agent: publishing and running campaigns

**The Owner's decision of December 18, 2026.** This decision replaces the old rule that Marketing never publishes,
launches or spends, but only for what the company authorizes. Marketing may:

- publish approved posts to accounts the company connected
- create approved Google Search campaigns paused, and, since December 27, 2026, Meta campaigns too ([`07-launch.md`](./07-launch.md))
- turn those campaigns on, pause them and change their budgets

Each of these is its own permission in Agent Controls, and spending also needs the Owner's ad-spend authorization.
The manual launch package still works for every channel.

Selestial's own acquisition (`convex/acquisition*.ts`, `lib/attribution`, the `/ai-team` campaign) stays separate.
The Marketing agent never reads or writes it.

## What exists, and its state

| Capability | Where | State |
|---|---|---|
| Publish or schedule an approved post to a Facebook Page | `lib/marketing/metaPages.ts`, `marketingExecution.publishMeta` | Implemented and tested against a fake Graph API. **Awaiting Meta app review** for `pages_manage_posts` before it works for any company. |
| Publish to the Page's linked Instagram account | same | Implemented and tested against a fake. **Awaiting Meta app review** for `instagram_content_publish`. Needs a photo. |
| Publish to Google Business Profile | `googleExecutors.marketingPost` (`createLocalPost`) | Implemented and tested with the job claim. **Awaiting live verification** with a real location: the v4 localPosts call has not been made against Google. |
| Create an approved Google Search campaign, paused | `marketingExecution.dispatch` → `googleAds.createDraft` → the existing `ads_campaign` job | Reuses the existing tested path. **Awaiting live verification**, as a test run in a Google test account (`07-launch.md`). |
| Turn on, pause, resume, change the daily budget (Google) | `googleExecutors.marketingAds` | Implemented and tested with the claim and Google's confirmation played. **Awaiting live verification.** |
| Meta ad campaigns (create, run, budget) | `marketingMetaAds.ts`, `lib/marketing/metaAds.ts` | Implemented and tested against a fake. **Switched off** (`META_ADS_MANAGEMENT`) and awaiting Meta's review of `ads_management`. While it is off, `ads_management` is never asked for and Meta launches stay manual, from the package. `04-meta-ads.md`. |
| One launch across Google and Meta | `marketingLaunches.ts` | Implemented and tested against stand-ins. Closed until `AD_LAUNCHES=on`. See [`07-launch.md`](./07-launch.md). |
| Ad-spend authorization, Stop Advertising, emergency pauses | `marketingSpend.ts`, `lib/marketing/spend.ts`, `marketingExecution.sweep` | Implemented and tested. |
| Capacity in cleaner-hours, numbers, diagnostics | `lib/marketing/capacity.ts`, `lib/marketing/metrics.ts` | Implemented and tested. |
| Chat | `lib/chat/marketingTools.ts`: `publish_marketing_post`, `marketing_campaign_step`, `marketing_spend_status`, `marketing_capacity` | Implemented and tested. |

## Permissions (Agent Controls)

All of these are rows in `lib/permissionCatalog.ts`, on the same Agent Controls levels: Off, Ask me first, Act and
notify me, Act automatically. A company that has no row yet gets the starting level. Adding these rows therefore
raised no existing company's authority.

| Action | Starts on | Notes |
|---|---|---|
| `marketing.schedule_post`, `marketing.publish_post` | Ask me first | Customers see the result. |
| `marketing.create_paused_campaign` | Ask me first | Creates the campaign paused. Nothing runs or spends. |
| `marketing.pause_paid_campaign` | Ask me first | A person's pause, Stop Advertising and an emergency pause never wait for this permission. |
| `marketing.activate_paid_campaign`, `marketing.resume_paid_campaign`, `marketing.adjust_budget` | **Off** | Money actions. Above Ask me first they need both money limits (per action and per day). A step above either limit drops back to Ask me first. |

No permission approves a budget. The **ad-spend authorization** does that, and only the Owner can give one.

- Approving a campaign's creative never authorizes spending.
- Connecting an ad account never authorizes creating or turning on a campaign.
- Only the Owner approves a step that spends (`approvals.ts` `ownerDecides`).
- Only the Owner creates a campaign in an ad account or turns one on from the screen (`campaignStep` is an
  `ownerMutation`).
- Anyone who manages Marketing can pause a campaign or stop advertising.

## The ad-spend authorization

`marketingAdAuthorizations`, one active per campaign (`marketingSpend.authorize`). It sets these terms:

- a daily budget range (at least / up to; the platform ceiling is $500 a day)
- a calendar-month limit and a total limit
- start and end dates, at most 92 days apart
- which operations it allows (turn on, turn back on, change the budget)
- optionally, an emergency stop: a cost per lead that pauses the campaign once spend passes an amount

The Owner reads a plain summary of the terms (`termsSummary`) and authorizes exactly that text. If the terms changed
since the summary was shown, the server refuses. An authorization ends when:

- its end date passes (the sweep pauses the campaign)
- the Owner revokes it (pauses the campaign)
- someone presses Stop Advertising
- a new version of the campaign is approved (`marketing.approve` → `supersedeAuthorizations`)

An authorization never carries over to new terms or a new version. Turning the campaign back on then needs a new one.

`spendVerdict` (`lib/marketing/spend.ts`) decides every spending step against the authorization in force at that
moment: its dates, its operations, the daily range, the month and total so far, and for any raise, a spend reading
from Google no older than 36 hours. It is checked three times:

1. when the step is prepared
2. when it is approved
3. by the worker immediately before Google is asked

A raise is also refused when the numbers say more spend won't help (`raiseBlocked`: leads that don't book, or a full
schedule).

## One path for every step

`lib/marketing/execution.ts` `prepareStep` is the only way in, for the agent, for Chat (as the agent) and for a person
on the screen:

1. **Check** (`checkStep`):
   - the company and the agent's pause
   - the post is approved and unchanged
   - the target is connected
   - photos are approved for public use; a real job photo also needs the customer's marketing permission
   - the campaign is approved and its execution is in the right state
2. **Authority.** For the agent, the level from Agent Controls. Off refuses. Ask me first files an approval, which
   only the Owner may decide for spending. For a person, their role decides.
3. **Spend.** The authorization verdict, for spending steps.
4. **Write once.** The row goes into `marketingActions` under a key built from what the step rests on (the post's
   revision, or the campaign's approved version, state and budget). Asking again finds the same row: no second
   approval, no second post.
5. **Start or wait.** A future post is `scheduled`. Anything else is queued for `internal.marketingExecution.dispatch`.

Every worker calls `claim` first. A Meta publish, a Business Profile post (`marketing_post` job) and a Google Ads change
(`marketing_ads` job) all do. `claim` checks again:

- the attempt count
- Agent Controls: a level turned down since the step was approved stops it
- the step itself
- the stamp: the post or the campaign changed
- the spend verdict

It then hands the worker only what it needs.

## Confirmation, retries and duplicates

- A target counts as published only when the platform returns the post's id. A post is `posted` only once every
  target confirmed it. A campaign is `active` only once Google Ads confirmed it.
- An answer that was lost (a server error, a reset connection) is `uncertain`, never failed and never retried blindly.
  The next attempt looks for the post first: on the Page or the Instagram account by matching the caption, or in the
  Business Profile's recent posts. It posts only if the post isn't there.
- The paused campaign is created through `createDraft` and the `ads_campaign` job, which find an existing campaign by
  name before creating one.
- `marketing_post` is held while the company is suspended (`googleWork.ts` `PUBLIC_WRITES`). `marketing_ads` is not, so
  a pause always goes through.

## The sweep (every 5 minutes, `crons.ts`)

- Publishes scheduled posts that are due, after the claim checks them again.
- Sends uncertain posts back to be looked for, after 10 minutes.
- Ends authorizations past their end date and pauses their campaigns.
- Pauses a campaign that has no authorization in force, has reached its month or total limit, or has passed the
  emergency stop. The pause is marked `emergency`. Nothing ever turns a campaign back on by itself: a pause by a
  person, by Stop Advertising or by an emergency can only be undone by the Owner, under an authorization.

## Numbers

`lib/marketing/metrics.ts` `metricsOf` computes the figures below. Each one is null when an input is unknown, and the
screens show null as "Not available", never as zero:

- cost per lead
- cost per booking
- lead-to-booking rate
- customer acquisition cost
- return on ad spend
- contribution

Leads that Google reports and leads Selestial confirmed are shown side by side and never added together.

The worked example in the tests: $1,019 spent, 65 leads, 2 bookings. That gives $15.68 per lead, $509.50 per booking
and a lead-to-booking rate of 3.08%. Spending more is never suggested. The finding `poor_conversion` goes to Sales.

`diagnose` returns findings, each with `moreSpendHelps: false` and the agent that should act:

- `poor_conversion` → Sales
- `capacity_full` → Recruiter
- `expensive_leads`, `no_leads`, `not_enough_data`

Capacity (`lib/marketing/capacity.ts`) counts free cleaner-hours over the next 14 days. It takes the availability of
ready cleaners, subtracts their time off, then subtracts scheduled jobs (duration × crew). It divides the result by the
usual crew size × hours per service, taken from completed jobs. For example, 40 free hours ÷ (2 × 2) = 10 services.

## Connecting where to publish

- **Facebook Page and Instagram.** Owner only. Creative Studio › Posts › Where they go starts `marketingPublishing.startConnect`.
  Meta returns to `/oauth/meta/pages/callback` (`http.ts`). The Owner picks one Page (`confirmConnect`).
  - The person's token is sealed to the connection (`seal`, MAILBOX_TOKEN_KEY). It is never returned to a screen. Page
    tokens are fetched at publish time.
  - This is a separate connection from Results' read-only Meta connection (`marketingMeta.ts`, `ads_read`). That one is
    unchanged.
- **Google Business Profile.** The existing Google connection with `business.manage` and exactly one verified location.

## Configuration still needed (none of it is in code; never paste secrets into chat)

1. **Meta app review.** `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic` and
   `instagram_content_publish`, for the Marketing Meta app.
2. **The redirect URI.** Register `https://<convex-site>/oauth/meta/pages/callback` in that app's Facebook Login
   settings.
3. **Environment variables.** META_MARKETING_APP_ID and META_MARKETING_APP_SECRET (already used for results) and
   MAILBOX_TOKEN_KEY, in each Convex deployment's environment variables in the Convex dashboard.
4. **Google.** Business Profile API access for `business.manage`. Google Ads access for the Google Cloud project
   for campaign changes in real accounts.
5. **Live verification.** One real post on a test Page, a test location and a test Google Ads account, each confirmed
   in the platform's own UI before telling anyone it works.

## Tests

- `convex/marketingExecution.test.ts`: end to end against fake providers. It covers:
  - starting levels and approval
  - confirmation and duplicates
  - lost answers
  - scheduling and photo approval
  - creating paused, then turning on with an authorization
  - money limits
  - recheck at run time
  - Stop Advertising and expiry
  - Chat
  - keeping companies apart
- `convex/lib/marketing/execution.rules.test.ts`: the pure rules. It covers:
  - the worked example
  - "Not available" for unknown figures
  - cleaner-hours
  - authorization terms and verdicts
  - the emergency stop
- `convex/marketingBoundaries.test.ts` replaces `marketingReadOnly.test.ts`. It checks:
  - each write path is reached from the one module it belongs to
  - every worker claims first
  - the read paths stay reads
  - besides posts, only three files can write to Meta, and only one can make or change a campaign
  - the permission rows and their starting levels
  - Chat goes through `prepareStep`
  - Selestial's own acquisition stays apart
