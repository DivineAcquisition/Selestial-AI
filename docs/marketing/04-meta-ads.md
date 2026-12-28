# Meta Ads

What a cleaning company can do with Facebook and Instagram advertising, how it works, and what is proven. Setting it up:
`meta-ads-operator-setup.md` (Selestial), `meta-ads-customer-setup.md` (the company). Trying it: `06-meta-demo.md`.

**Status, December 27, 2026: built and tested against a pretend Meta. Nothing here has touched a real Meta account.** Written for Graph and Marketing API v27.0.

## What existed, and what this added

| | Before | Now in code | Tested | Needs from Meta |
| --- | --- | --- | --- | --- |
| Ad results | Read for campaigns recorded by hand | Whole account found; existing campaigns followed without rebuilding | Fake Meta | `ads_read` review, Business Verification |
| Form leads | CSV file | Signed webhook into Sales, with file, history and a daily check as backups | Fake Meta | Review of five permissions |
| Website bookings | By tracking code | Also by Meta's campaign number or a word already in the link; first and last visit kept | Real booking flow, no Meta involved | Nothing |
| Money | Completed-job value | Collected payments less refunds, new customers, cost of each | Test records | Nothing |
| Conversion feedback | Selestial's own ads only | The company's own dataset, separate and off | Fake Meta | `ads_read` review |
| Paid campaigns | Google only | Created paused, turned on, paused, budgeted, behind their own switch and off | Fake Meta | `ads_management` review |
| Organic posts | Built | Unchanged; shown beside the rest | Fake Meta | Its own review |
| Removal and deletion callbacks | Missing | Built | Signed fake requests | Registering the addresses |

## Six capabilities, never one connection

Reporting, form leads, website bookings, conversion feedback, paid campaigns and posts each have their own state, asset, check and next step
(`marketingMetaAccess.overview`). Connecting one never grants another. The states: not available yet, not connected, finish setting up, waiting for a test,
working, delayed, access lost, disconnected. **"Working" needs proof**: a read that finished, a lead that arrived, a visit through a tracked link. A saved token or a
valid app secret isn't proof.

- Reporting is `marketingConnections` and `convex/marketingMeta.ts`, still `ads_read` alone.
- Leads, feedback and paid campaigns are `marketingMetaGrants` and `convex/marketingMetaAccess.ts`, one row per capability.
- Sign-in: one use, ten minutes, bound to the company, the Owner, the capability, the app and this deployment. The Owner who started picks the asset. A failed try never replaces a connection that works.
- Access is sealed per connection. It is never in a response, a log, an export or the browser.
- The Owner connects, agrees and allows spending. Managers follow campaigns, choose forms and retry. Office reads. Marketing has to be in the plan: Recruiter or Prospector alone doesn't count. All of it is checked on the server.

## Leads

1. Meta calls `POST /webhooks/meta/leadgen`. The signature is checked over the exact body before anything is read. The notice is written down, then Meta gets its answer.
2. The company comes from the Page and form, never from the notice. A form nobody chose is kept waiting.
3. The lead is read with the Page's access. Slow-downs and outages are retried for hours; after that a person sees it, with the reason and **Try again**.
4. It is filed through Sales' own `fileInquiry` under `meta-lead:<id>`. The CSV import, history and daily check use the same key, so **one lead is one inquiry however it arrives**.
5. The owner of the form is told once, with the campaign, the service and a link to the lead.

- **Permission.** Filling in a form isn't permission to text or email. Only a box the person ticked is, for the channel its words name, and the words are stored. A pre-filled phone number isn't a verified one.
- **First reply.** By default a person replies. If the company chooses, Sales replies first, but only to someone who ticked the box, on a new lead, under the existing Sales rules, plan, limits and quiet hours. Anything found late waits for a person.
- **Hostile text.** Answers are data. They are shortened, and never read as instructions.
- **Changed form.** Leads still arrive and wait; the mapping has to be checked again.
- **Two companies on one Page.** A form's leads go to one of them.
- **Backups.** Every 10 minutes: leads whose reader stopped. Hourly: held leads whose cause is gone. Once a day per form: Meta's list for 3 days, compared with what arrived. History is asked for, counted first, and never contacts anyone.
- Settled delivery records go after 90 days. Meta deletes its copy then too.

## Campaigns

- The account is read every 6 hours and on request: 30 days, by day, at account, campaign, ad set and ad level. A second read replaces days, never adds.
- **Follow** makes a record for a campaign that already runs. It has results and nothing to edit, approve or run. Selestial never writes to it.
- **Matching a visit:** the tracking code, then the company's own word for it (`utm_campaign`), then Meta's campaign number (`utm_id`). Similar names never match. Meta's `ad_id` on a lead leads to its campaign through the reporting connection.
- **Credit:** the first campaign keeps it. A later one is written beside it (`last`), shown as a count, and changes no number.
- Another ad account starts over. The old numbers stay with the old account.
- Spending of campaigns not followed is shown as the account's total, never inside a campaign.

## Numbers

One place works them out: `convex/lib/marketing/outcomes.ts`. Meta's figures and the company's are labelled and never added together.

| Shown as | Is |
| --- | --- |
| Asked | People in Sales through this campaign, plus those who finished a request or booking on the page. Each once |
| Booked | Confirmed cleanings that weren't cancelled. A request or walkthrough isn't one |
| Each person who asked | Spend ÷ asked |
| Asked, then booked | People who asked and have a booking ÷ asked |
| Each booking | Spend ÷ booked |
| New paying customer | Someone whose first payment ever was for this campaign's work, not all refunded |
| Collected | Payments that arrived, less refunds. Not the price of a job, and not a quote |
| Collected for each $1 | Collected ÷ spend. Not worked out when the ad account isn't in US dollars |

The acceptance case is a test, not a screen: $300 spent, 20 asked, 5 booked, 3 new customers, $900 net give **$15, 25%, $60, $100 and 3.0×**, the same after a repeated notice and a refund (`convex/marketingMetaCampaigns.test.ts`).

A figure that can't be worked out says why instead of showing zero. Signals (slow replies, few bookings, clicks with no arrivals, stuck leads, full crews) go to the weekly review as findings. **They never change spending.**

## Conversion feedback

Off until: the switch, a dataset the Owner picks, a test event, and the Owner's yes to exact wording.

- **What:** qualified, scheduled, paid, once each, with Meta's lead number. The first real payment only, with its amount.
- **Whom:** only people from the company's own Instant Forms, only outcomes after it was turned on, never someone who asked not to be contacted.
- **Never:** a name, email, phone, address, answer or note. Never a request or walkthrough as a sale.
- **Website bookings aren't sent, and hosted booking pages load no Meta Pixel.** Those pages don't ask people about ad measurement, so there is no permission to rely on. Adding it means a consent choice on the page first.
- A refund isn't reversed at Meta. Selestial's own numbers do take it off.
- Retried for about 9 hours with the same event number, so Meta counts it once. A deployment that isn't production sends tests only.

**Selestial's own advertising is separate** (`metaConversions.ts`, `meta-conversions.md`): no shared setting, table or code, and a test that says so.

### Checking Selestial's own acquisition still works

Run after deploying this. Nothing in it changed; this is how to see that.

1. **Consent:** open `www.selestial.io` in a private window. Before answering the cookie banner, no request goes to `facebook.com`. Decline: still none. Accept: one PageView.
2. **Demo booking:** book a demo with a test email after accepting. In Events Manager, Selestial's own dataset shows one Schedule, with its browser and server copies counted as one.
3. **First paid subscription:** in Stripe's test mode on the sandbox, finish checkout. One Subscribe and one Purchase appear, for the same first payment. Renew: neither again.
4. The settings `META_PIXEL_ID` and `META_CONVERSIONS_API_ACCESS_TOKEN` are unchanged, and no `marketingConversionEvents` row names that dataset.

## Paid campaigns

Off by default, and to stay off until reporting and leads have run cleanly. With the switch off the launch package is the way, as before.

- **It adds no second way to spend.** Every step is an action in the existing execution framework, checked again just before Meta is asked, under the Owner's ad-spend authorization.
- **Making:** from an approved version. The Owner reads exactly what will be made: account, page, audience, budget, dates, words, picture, destination. Any change after that means reading it again. The campaign, creative, ad set and ad are each made paused and read back.
- **A lost answer** is looked up before anything is made again.
- **Turning on:** only if Meta still has exactly what was made. The ad set's own end date is set to the authorization's end first, so Meta stops it even if Selestial can't.
- **Pausing** says pending, then confirmed or **unable to confirm**, with a link to Ads Manager. It is never called paused before Meta says so.
- **From Launch ads** ([`07-launch.md`](./07-launch.md)) the same worker also takes a total budget, dates, named cities and an Instagram choice, and compares all of it with what was approved before turning anything on.
- **Kept narrow:** US dollars, ZIP codes, adults, no other targeting, one picture. No ads about jobs, housing or credit. Anything else uses the launch package.
- **Said on the screen:** Meta may pass the daily budget on one day, and Selestial reads spending every few hours, so a limit can be passed before it is seen.

## Decisions worth knowing

- **`ads_management` isn't asked for with leads**, though Meta lists it as a dependency of `leads_retrieval`. It can spend money and nothing in lead capture needs it. This may cost a round of App Review (operator guide, step 7).
- **One sign-in address** for results, leads, feedback and campaigns, told apart by the one-time value. Fewer things to register.
- **The sandbox can't receive real Meta calls**: its web addresses forward to production. The simulated Meta stands in, and always says so.

## Release matrix

| | Approval | Automated tests | Test Meta account | Production | What blocks it | Rollback |
| --- | --- | --- | --- | --- | --- | --- |
| 1. Reporting | Unverified | Pass | None | None | `ads_read` review, Business Verification | Owners disconnect; clear the app settings. CSV and hand entry work |
| 2. Form leads | Unverified | Pass | None | None | Five permissions; the two review risks; webhook registered | `META_LEAD_CAPTURE=off`. Waiting leads are kept |
| 2. Website bookings | Not needed | Pass | Not needed | None | Nothing | Reverting the code. Earlier matching carries on |
| 3. Conversion feedback | Unverified | Pass | None | None | Step 1, then one willing company | `META_CONVERSION_FEEDBACK=off` |
| 4. Paid campaigns | Unverified | Pass | None | None | `ads_management` review; a full run in a test ad account | Pause every campaign, see it confirmed, then `META_ADS_MANAGEMENT=off` |
| Organic posts | Unverified | Pass | None | None | Its own review (`02-execution.md`) | Disconnect the Page |

Release in that order. Each step waits for the one before it to run cleanly for a real company.

## Migration and rollback

- **No migration.** Seven new tables (`marketingMetaGrants`, `marketingLeadForms`, `marketingLeadDeliveries`, `marketingExternalCampaigns`, `marketingAdStats`, `marketingConversionEvents`, `marketingMetaOperations`), and new optional fields on existing ones. Old rows read as before.
- **After deploying with every switch off,** the one visible change is the new Ad accounts page and Meta campaigns. Companies already connected for reading start having their whole account listed, with the permission they already gave.
- **Rolling back the code:** turn the switches off first, and pause any campaign Selestial runs in Meta. Older code refuses rows it doesn't know, so if the new Sales source `meta_lead` or a followed campaign exists, revert the screens and functions but keep the schema.
- **Four new schedules** in `convex/crons.ts`: account read (6 h), stuck leads (10 min), missed and held leads (1 h), feedback (15 min).

## Routes

| | |
| --- | --- |
| Set up Meta | `/app/agents/marketing/results?view=connections` |
| Lead forms, test, deliveries, history | `/app/agents/marketing/results?view=forms` (`#test`) |
| Campaigns in the account | `/app/agents/marketing/results?view=campaigns-meta` |
| One campaign | `/app/agents/marketing/results?view=campaigns-meta&campaign=<id>` |
| Conversion feedback | `/app/agents/marketing/results?view=feedback` |
| Paid campaign panel | `/app/agents/marketing/campaigns/<id>?stage=launch` |
| Backend | `GET /oauth/meta/callback`, `GET /oauth/meta/pages/callback`, `GET` and `POST /webhooks/meta/leadgen`, `POST /webhooks/meta/deauthorize`, `POST` and `GET /webhooks/meta/data-deletion` |

## Tests

- `convex/marketingMetaLeads.test.ts`, `marketingMetaCampaigns.test.ts`, `marketingMetaAds.test.ts` (with conversion feedback), `sandboxMeta.test.ts`: the real functions against a fake Meta (`tests/metaHarness.ts`).
- `convex/booking.test.ts`: a visitor from a followed ad, through the real booking page.
- `convex/marketingBoundaries.test.ts`: besides posts, only three files can write to Meta, none can reach Selestial's own advertising, and no screen names a write permission.
- `src/components/app/marketing/marketing.test.tsx`: what each role sees.
- `node tests/visual/meta-ads.mjs [dir]`: the whole setup in a browser, at desktop and phone size.

### Results, December 27, 2026

| Kind of evidence | What ran | Result |
| --- | --- | --- |
| **Pretend Meta, on this computer** | Whole unit and integration suite, with `main` merged in | 7,359 pass, 0 fail, 28 skipped as before |
| | Type checks: backend, and site with tests. Lint on every changed file | Clean |
| | `tests/visual/meta-ads.mjs`, desktop and 360 px phone | 18 of 18 |
| | `tests/visual/marketing-agent.mjs` (the existing Marketing pages) | 12 of 12 |
| | `tests/visual/press-everything.mjs` on nine new pages, 96 controls | 94 do something; 2 are switched off on purpose |
| | New pages in light and dark, 320 to 1440 px | None wider than the screen |
| | Production build with no backend and no keys; browser code searched for Meta settings and secrets | Builds; none found |
| **A test Meta account** | Nothing | **None.** Needs the steps in `meta-ads-operator-setup.md` |
| **Production** | Nothing | **None** |
