# Launching ads on Google and Meta

An Owner says what work they want, reads the ads and one budget, allows the spending, and can stop it. Selestial makes
and runs the campaigns in the company's own Google Ads and Meta ad accounts. The Owner's shorter version is
[`05-launch-guide.md`](./05-launch-guide.md).

**State on December 27, 2026.** Built and tested against stand-ins. **No request in this work reached Google or Meta.** Nothing is deployed.
Launch ads is closed in every environment until `AD_LAUNCHES=on`, and Meta also needs `META_PAID_ADS`.

## Is it ready

| | Google Search | Meta to a page | Meta instant form | Both together |
|---|---|---|---|---|
| Connect | Existing connection. Works with several accounts. | Built. Needs Meta's review (1) | Built. Needs (1) | As each |
| Draft | Ready | Ready. Needs an approved photo. | Ready. Needs (1) to list the forms | Ready |
| Create paused | Built. Needs (2), (3) | Built. Needs (1), (4), (5) | Built. Needs (1), (4), (5) | As each |
| Authorize | Ready | Ready | Ready. Held until a test lead comes back. | Ready. Both or neither. |
| Turn on | Built. Needs (2), (3) | Built. Needs (1), (4), (5) | Built. Needs (1), (4), (5) | Built. If one can't start, the other is paused. |
| Receive leads | Ready through the published Selestial page | Same page | Built. Needs (1), (6) | Counted once |
| See results | Built. Needs (2), (3) | Built. Needs (1), (5) | Built. Needs (1), (5) | As each |
| Stop | Built. Needs (3) | Built. Needs (5) | Built. Needs (5) | Each is confirmed on its own |

"Ready" means it needs nothing from outside Selestial. What is missing:

1. **Meta app review**, Advanced Access for `ads_management`, `pages_show_list`, `pages_read_engagement`,
   `pages_manage_ads`, `pages_manage_metadata` and `leads_retrieval`, plus Business Verification. Until then only people with a role on
   the app can connect.
2. **Google Ads developer token** at Basic or Standard access.
3. **Google, never run live:** creating, reading back, turning on and pausing through this path. Use a Google test account first.
4. **Meta, unclear in its documentation:** `targeting_automation.advantage_audience`, when
   `is_adset_budget_sharing_enabled` is required, and the `status` field on a Page's `leadgen_forms`. The first paused campaign shows whether Meta accepts what is sent.
5. **Meta, never run live:** every request in `lib/marketing/metaAds.ts`.
6. **Lead notices:** the app's `leadgen` webhook, set up in Meta's app dashboard and proven with a test lead.

## Evidence, kept apart

| Kind | What there is |
|---|---|
| Simulated | `convex/marketingLaunches.test.ts` (33 scenarios), `tests/journey/launch.journey.ts` (4 runs in a real browser, desktop and phone). They use Selestial's own functions, queue and workers. Google Ads and Meta are `tests/fakeAds.ts`, which keeps state: it reads back what was really sent. |
| Provider test account | None. No credentials were available. |
| Production | None. No live ad, spend, lead or message. |

## How it works

One draft (`marketingLaunches`) holds what was asked and every version of the plan. Under it is one ordinary Marketing campaign for each
channel, so the advanced editor, results and Stop Advertising keep working. There is one set of records, one queue and one spending rule.

| Step | Code |
|---|---|
| The owner's words to a plan, and changes in words | `lib/marketing/brief.ts`, `compose.ts`, `launches.ts`. Rules, not a model: free, and the same words give the same plan. |
| Money and dates | `lib/marketing/launchPlan.ts` |
| Plan to provider settings | `lib/marketing/instructions.ts` `instructionsFor`, the only translation. The previews, the approval, what is sent and what is checked all read it. |
| Google | `lib/google/ads.ts`, `googleExecutors.ts`, through the existing jobs |
| Meta | `lib/marketing/metaAds.ts`, the only file that can change a Meta ad account, called only by `marketingMetaAds.ts`. Separate from the read-only reader (`meta.ts`) and from publishing posts (`metaPages.ts`). |
| Compare what exists with what was approved | `lib/marketing/readback.ts` |
| Screens | `src/components/app/marketing/launch-ads/` |

**Three ways in, one draft:** Marketing › Launch ads, Chat (`prepare_ad_launch`), and Campaigns › Launch or reuse. Reuse takes new dates and needs
a new approval.

**Two Owner decisions:**

1. **Approve ads and prepare** saves the exact settings, makes each campaign paused, then reads it back. It can't spend.
2. **Authorize spend and launch** shows the amounts and dates for each channel and the total. The server refuses it if anything on the page
   changed. It writes one authorization for each channel, all or none, then turns them on or schedules them.

A Manager can plan, change, send to the Owner, pause and stop. Chat can plan, change, send and stop, and can never approve or authorize.
An approval lasts 14 days.

**Before each request that changes an ad account** the worker checks again: the plan, the pause, the approval, the permission to spend, the
account, what is really in the account, and the release switch.

### What the money words mean

| Words | Meaning |
|---|---|
| Planned | Daily average times days. $30 a day for 14 days is $420, for everything together. |
| Enforced by the platform | Only with "Never charge more than the total". Google gets a campaign total budget and Meta a lifetime budget with an end time. The combined maximum is the two added: neither can use the other's. |
| Watched by Selestial | Reported spend is read and the ads are paused at the planned total. Reports run late, so a little more can be spent. A safeguard, never called a cap. |
| Actual | Only what Google or Meta reported. Not known is shown as not known, never $0. |

A daily average isn't a daily limit. Google documents up to twice the average on one day; Meta up to 25% more. The recommendation splits a
combined budget evenly and says so, because a new advertiser has no results to split it by. Under $20 a day for each channel it recommends one.

### When something goes wrong

| What | What happens |
|---|---|
| One channel can't be made | The other stays paused. Try again, or go on with one after approving again. |
| One starts and the other can't | The one that started is paused, the Owner is told, and nothing continues without a new decision. |
| An answer is lost, or a double press | The account is searched by the step's own name before anything is made again. Provider ids are saved one at a time, so a retry carries on. |
| Stop is pressed | Permission ends first, waiting starts are cancelled, then each ad is paused. If a pause isn't confirmed the page says it may still be spending, with a link, and Selestial keeps trying. |
| Access is lost | Said as "can't see it or pause it", never as stopped. Disconnecting is refused while an ad is on. |
| Changed in the ad account | A budget or date change blocks turning it on and pauses it when it is on. |
| An ad is rejected | The platform's reason, and Reuse to change it. |

### Leads and results

A lead from an instant form arrives at `/webhooks/meta/leads`. Meta's signature is checked, then the lead is read from Meta by its id. It is also
looked for on the ad every sweep in case the notice was lost. One Meta lead id makes one inquiry, and the same key covers a downloaded leads file. It goes to Sales with no permission to text or email.
Test leads never become inquiries. Leads from ads Selestial didn't make are counted as unmatched and not filed.

Spend and platform leads come from Google and Meta. Inquiries, qualified, walkthroughs, bookings and money collected after refunds come from the
company's records. A customer or job that touched both ads counts once in the total. A walkthrough is never counted as a paid job.

## Release switches

| Setting | Effect |
|---|---|
| `AD_LAUNCHES` | `on` opens Launch ads. Any other value: no new launch, nothing made and nothing turned on through it, waiting starts included. Pausing and stopping work. |
| `META_PAID_ADS` | `off` (default, and any other value): nothing on Meta. `paused_only`: campaigns can be made and never turned on. `on`: everything. Pausing works in all three. |
| `META_WEBHOOK_VERIFY_TOKEN` | At least 16 characters. Without it the webhook refuses Meta's check. |
| `META_MARKETING_APP_ID`, `META_MARKETING_APP_SECRET` | The Meta app. Already used for results. |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Without it nothing reaches Google Ads. |
| Agent Controls | The existing rows for creating, turning on, pausing and budgets, for each company. |
| Plan | Marketing on Operate or Expand, as before. |

A deployment that isn't production refuses every request that changes a Google or Meta ad account.

`AD_LAUNCHES` opens Google for every company with Marketing, so do the Google checks below first. The campaign editor's own Google path, which was there before, doesn't
use this switch. It now also sends the tracked link and excluded searches it was already showing, and stops if an area isn't one exact place.

## Setup for an operator

**Google**

1. Set `AD_LAUNCHES=on` where you test, never first in production. Confirm the developer token's access level in the Google Ads API Center.
2. In a Google **test** account run one launch: prepare, compare it by eye in Google Ads, turn on, pause, stop.
3. In a real account Selestial owns, prepare one campaign paused and compare. Turn on only with approval for that spend.

**Meta**

1. In the Marketing app add `https://<convex-site>/oauth/meta/ads/callback` to the valid OAuth redirect addresses.
2. Set `META_WEBHOOK_VERIFY_TOKEN`, then add the webhook `https://<convex-site>/webhooks/meta/leads` for the Page field `leadgen`.
3. Set `META_PAID_ADS=paused_only`. Connect with a person who has a role on the app. Prepare one campaign and compare it in Ads Manager.
4. Publish an instant form, send a test lead from Selestial and see it arrive.
5. Submit the review. What to say is in Settings › provider readiness (`lib/providers/readiness.ts` `applications`).
6. After approval, set `META_PAID_ADS=on`.

`npx convex run marketingSetupCheck:run` says which settings are missing. It makes no change anywhere.

## Deploying and going back

**Migration.** None to run. Six new tables (`marketingLaunches`, `marketingLaunchVersions`, `marketingMetaDrafts`, `marketingMetaAdsConnections`,
`marketingAdAccounts`, `marketingLeadDeliveries`). Existing tables gain optional fields and new allowed values. Existing campaigns, launches and
authorizations are read as before.

**Going back.**

1. Set `AD_LAUNCHES=off`, or only `META_PAID_ADS=off` for Meta alone. Nothing new can be made or turned on. Pausing still works. This alone is usually enough.
2. **Stop every launch that is on, and see each one confirmed.** Older code can't see or pause a Meta campaign.
3. Go back to the earlier release only then. Convex refuses a schema that doesn't match its records, so an older schema fails while rows use the
   new tables, fields or values. Prefer keeping this schema and reverting the code around it.

## Provider contracts, read December 27, 2026

| Provider | Version | Used for |
|---|---|---|
| Google Ads API | v26 ([release notes](https://developers.google.com/google-ads/api/docs/release-notes)) | [Campaigns](https://developers.google.com/google-ads/api/docs/campaigns/create-campaigns), [budgets](https://developers.google.com/google-ads/api/docs/campaigns/budgets/create-budgets), [targeting](https://developers.google.com/google-ads/api/docs/targeting/criteria), [how daily budgets are spent](https://support.google.com/google-ads/answer/1704424) |
| Meta Marketing API | v27.0 ([changelog](https://developers.facebook.com/docs/marketing-api/marketing-api-changelog)) | [Campaigns](https://developers.facebook.com/docs/marketing-api/reference/ad-campaign-group), [budgets](https://developers.facebook.com/docs/marketing-api/bidding/overview/budgets), [lead ads](https://developers.facebook.com/docs/marketing-api/guides/lead-ads), [lead notices](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen) |

Used from knowledge and **not** confirmed in the documentation: Google's account and billing-status fields, its ad approval values, and the English
language constant.

## Proof

| Scenario | Where, in `convex/marketingLaunches.test.ts` |
|---|---|
| 1. Google only, two accounts | "Scenario 1" |
| 2. Meta only, commercial walkthroughs: instant form sent twice, website, no photo, rejected ad | "Scenario 2" |
| 3. Both: $18 and $12 a day for 14 days is $252, $168 and $420 (a test case, never a default) | "Scenario 3" |
| 4. Interrupted setup | "Scenario 4" |
| 5. Failures | "Scenario 5" |
| 6. Permissions, isolation and counting | "Scenario 6" |

`convex/marketingBoundaries.test.ts` checks the code itself: one file can change a Meta ad account, one worker calls it, that worker checks again before each
change, and Chat has no way to approve or authorize.

**Sandbox demonstration.** No accounts or settings needed:

```bash
JOURNEY_SHOTS=./launch-shots npx vitest run --config tests/journey/vitest.config.ts tests/journey/launch.journey.ts
```

**Measured, from one scripted desktop run:** 3 presses, one typed sentence (158 characters) and no questions from Marketing's home to an ad to review. Selestial's
own part took about 3 seconds on local stand-ins. **No person has been timed.** The two-minute target is likely for a company whose services, area and page are set up, and it is unproven.

## Known limits

- Meta creates single-photo ads. No video, carousels or audiences.
- An instant form is made and published in Meta. Selestial uses it as it is.
- A campaign that has run can have only its budget changed. Anything else is a new launch.
- An ad has to be in one of the areas Google and Meta know by exact name or ZIP code. Neither radius nor hand-drawn areas are offered.
- Making a photo with AI happens in Creative Studio, with its cost shown and its own approval. It isn't inside the launch.
- Requests from a company's own website are matched only if that site sends them to Selestial. For Meta this must be seen once before spending.
