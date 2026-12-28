# Meta Ads: setting up Selestial's side

For Malik and whoever runs Selestial's Meta app. Cleaning companies have their own guide: `meta-ads-customer-setup.md`.
How it works and why: `04-meta-ads.md`. Every fact about Meta here was read in Meta's documentation on **December 27, 2026**, for **Graph and Marketing API v27.0** (sources at the end).

**Nothing here is live.** The code is tested against a pretend Meta only. No Meta setting was changed, no permission was requested, and nobody
could look inside the Meta app. Every approval below is **unverified** until you see it yourself.

---

## What Malik needs to do in Meta, in order

Do steps 1 to 6 for ad reporting. Do 7 to 10 when you want form leads. Leave 11 and 12 until later.

### 1. Open the right app

- **Where:** [developers.facebook.com/apps](https://developers.facebook.com/apps). Open the app Marketing uses. On the backend it is `META_MARKETING_APP_ID` if set, otherwise `META_APP_ID`.
- **How to confirm:** in the [Convex dashboard](https://dashboard.convex.dev) open the production deployment (`stoic-gazelle-731`), then Functions, `marketingSetupCheck:run`, Run with no arguments. `meta.detail` names the app Meta recognized. Compare it with **App settings › Basic › App ID**.
- **If it's missing:** you aren't an administrator of that app. Ask whoever made it to add you under **App roles › Roles**.
- **Recommended:** a separate app for Marketing, because `META_APP_ID` may also serve Selestial's own advertising. To do that, create the app, then set **both** `META_MARKETING_APP_ID` and `META_MARKETING_APP_SECRET`. Setting only one turns Meta off on purpose; it never falls back.

### 2. Fill in the app's basics

- **Where:** App settings › Basic.
- **Enter:**

  | Field | Value |
  | --- | --- |
  | App domains | `selestial.io` and `stoic-gazelle-731.convex.site` |
  | Privacy policy URL | `https://www.selestial.io/privacy` |
  | Terms of service URL | `https://www.selestial.io/terms` |
  | User data deletion | Choose **Data deletion callback URL** and paste `metaAddresses.dataDeletion` from the setup check |
  | Category | Business and pages |
  | App icon | Selestial's mark, 1024 × 1024 |

- **How to confirm:** Meta saves the page without a red field.
- **Before you submit for review:** open `https://www.selestial.io/privacy` and see the section "Leads and ad results from Facebook and Instagram". Meta reads that page. It came with the version of December 27, 2026, and says that receiving leads isn't switched on yet. After you turn `META_LEAD_CAPTURE` on, publish a new version without that line.

### 3. Paste the addresses

- **Where to get them:** `marketingSetupCheck:run` prints them in `metaAddresses`. Copy them from there. On production they should be:

  | What | Address | Where it goes in the Meta app |
  | --- | --- | --- |
  | Sign-in for results, leads, feedback, campaigns | `https://stoic-gazelle-731.convex.site/oauth/meta/callback` | Facebook Login for Business › Settings › Valid OAuth Redirect URIs |
  | Sign-in for organic posts | `https://stoic-gazelle-731.convex.site/oauth/meta/pages/callback` | Same field |
  | Someone removes the app | `https://stoic-gazelle-731.convex.site/webhooks/meta/deauthorize` | Facebook Login for Business › Settings › Deauthorize callback URL |
  | Someone asks for deletion | `https://stoic-gazelle-731.convex.site/webhooks/meta/data-deletion` | App settings › Basic (step 2) |
  | A new lead (step 8) | `https://stoic-gazelle-731.convex.site/webhooks/meta/leadgen` | Webhooks › Page |

- **Also set there:** Client OAuth login, Web OAuth login, Enforce HTTPS and Strict mode **on**. Embedded browser login **off**.
- **How to confirm:** paste a redirect address into **Redirect URI Validator** on the same page. It must say it is valid.
- **If Facebook Login for Business isn't in the menu:** add it from the app's Dashboard › Add product.
- **If the setup check prints something else** (such as `api.selestial.io`), use what it prints: Meta compares the address letter by letter.

### 4. Verify Selestial's business

- **Where:** [business.facebook.com/settings](https://business.facebook.com/settings) › Security Center › Start verification. Then in the app: App settings › Basic › Verification, connect that business.
- **Enter:** Divine Acquisition's legal name, address, phone and website exactly as on its registration document.
- **How to confirm:** Security Center says **Verified**.
- **If the button is missing:** Meta offers it once an app in that business asks for access that needs it. Start step 6, then come back.

### 5. Try reporting with your own ad account first

Someone with a role on the app can connect before any review.

- **Where:** Selestial › Marketing › Results › Ad accounts › Connect an ad account, as an Owner.
- **How to confirm:** choose the account. Within a few minutes **Ad results** says **Working**, and `metaSteps` for `reporting` says `end_to_end: ok`. Open Ads Manager for the same 30 days and compare the total.
- **If it says Meta didn't grant ads_read:** in the app, **App Review › Permissions and features**, request `ads_read`, and sign in with a person who has a role on the app.

### 6. Ask Meta to approve reading other companies' ads

- **Where:** App Review › Permissions and features › `ads_read` › Request advanced access. Also request **Ads Management Standard Access** (a feature) if Meta lists it for the calls you make.
- **Enter:** the text and recording from "The review package" below.
- **How to confirm:** the permission says **Advanced access**, or **Full Access** where Meta uses the new tier name. Then have a company with no role on the app connect. Only that proves it.
- **If refused:** Meta's email says why. Fix that one thing and resubmit. Reporting by CSV and by hand works meanwhile.

### 7. Decide about form leads (read this first)

Two things in Meta's own documentation could stop approval. Selestial's code can't settle either.

- **`leads_retrieval` lists other permissions as dependencies:** `ads_management`, `ads_read`, `business_management`, `pages_manage_ads`, `pages_read_engagement`, `pages_show_list`. Selestial asks for only the Page ones, because nothing it does with leads needs the rest. Meta's form may insist on them.
- **`pages_manage_ads` normally wants a recording of someone creating an ad in your product.** Lead capture creates no ads. Meta's lead guide requires the permission to list a Page's forms.

**What to do:** submit as written below and explain it in the notes. If Meta insists, tell engineering before adding `ads_management`: it lets an app spend money, so it would belong with paid campaigns (step 12) and not with leads.

### 8. Turn on lead delivery

1. **On the backend** (Convex › `stoic-gazelle-731` › Settings › Environment variables), set `META_WEBHOOK_VERIFY_TOKEN` to a new random text of 16 characters or more. `openssl rand -hex 24` makes one. Keep it in the password manager.
2. **In the Meta app:** Webhooks › choose **Page** › Subscribe to this object. Paste the leadgen address from step 3 as the Callback URL and the same text as the Verify token. Press **Verify and save**.
3. In the list of fields, **subscribe** to `leadgen`. Nothing else.
4. **On the backend,** set `META_LEAD_CAPTURE` to `on`.
5. **Ask for a new version of the Privacy Notice** without its last line about Meta, which says this isn't switched on.

- **How to confirm:** `metaSteps` for `leads`: `configuration`, `provider` and `subscription` are `ok`.
- **If Verify and save fails:** the text differs, or is shorter than 16 characters, or the backend hasn't been deployed with this code.

### 9. Prove one lead, from end to end

1. As an Owner, connect a Page **you** manage: Ad accounts › Connect a Page.
2. Choose what its form is for, then press **Send its leads to Sales**.
3. Open the [Lead Ads Testing Tool](https://developers.facebook.com/tools/lead-ads-testing), pick the Page and form, press **Create lead**.

- **How to confirm:** within a minute the page says **Test, arrived**, and `metaSteps` for `leads` says `end_to_end: ok`. No customer or message is made. Meta keeps one test per form: press **Delete lead** to try again.
- **If nothing arrives:** use the tool's **Track status**. "Pending" means no app is listening: repeat step 8. An error names the address that refused.

### 10. Ask Meta to approve leads

- **Where:** App Review, for `leads_retrieval`, `pages_manage_ads`, `pages_manage_metadata`, `pages_show_list`, `pages_read_engagement`, together.
- **How to confirm:** all five say Advanced (Full) access, and a company with no role on the app gets a real lead.

### 11. Later: conversion feedback

Uses `ads_read`, already approved in step 6. Set `META_CONVERSION_FEEDBACK` to `on`. Each Owner still picks a dataset, tests it, agrees to the wording and turns it on. **Do it last of the three, on one willing company.**

### 12. Much later: paid campaigns

Needs `ads_management` (Advanced access) and `META_ADS_MANAGEMENT=on`. **Leave it off** until reporting and leads have run cleanly for real companies, and someone has created, paused and budget-capped a campaign in a test ad account.

---

## Permissions, and what each one is for

"Token" is whose access the call uses. "Access level" is what companies outside Selestial's own business need.

| Capability | Meta calls | Permission | Token | Access level | What the person needs in Meta | Without it |
| --- | --- | --- | --- | --- | --- | --- |
| Ad results | `me/adaccounts`, `act_<id>/campaigns`, `act_<id>/insights`, `<ad id>` | `ads_read` | The Owner's | Advanced + Business Verification | At least **View performance** on the ad account | CSV import, hand entry |
| Form leads: which Pages | `me/accounts` | `pages_show_list`, `pages_read_engagement` | The Owner's | Advanced | A task on the Page | Leads CSV |
| Form leads: get told | `<page>/subscribed_apps` | `pages_manage_metadata` | The Page's | Advanced | Full control or the right Page task | A daily check still finds leads |
| Form leads: list forms | `<page>/leadgen_forms` | `pages_manage_ads` | The Page's | Advanced | **Ads** task on the Page | Leads CSV |
| Form leads: read a lead | `<lead id>`, `<form>/leads`, `<form>/test_leads` | `leads_retrieval` | The Page's | Advanced | Ads task, and Leads Access if the business limits it | Leads CSV |
| Website bookings | none | none | none | none | none | Works today |
| Conversion feedback | `act_<id>/adspixels`, `<dataset>/events` | `ads_read` | The Owner's | Advanced | Access to the dataset | Nothing is sent |
| Paid campaigns | `act_<id>/campaigns`, `adcreatives`, `adsets`, `ads`, and changes to those | `ads_management`, plus the Page permissions | The Owner's | Advanced | **Manage campaigns** on the ad account, Ads on the Page | Launch package |
| Organic posts | `<page>/photos`, `<page>/feed`, `<ig user>/media` | `pages_manage_posts`, `instagram_basic`, `instagram_content_publish` | The Page's | Advanced | Create content on the Page | Copy and post by hand |

**Not asked for, on purpose:** `business_management`, `pages_messaging`, `email`, `public_profile` extras, and `ads_management` anywhere but paid campaigns.

**Facebook Login for Business configurations** (optional). If you make one configuration per capability, put its ID in the matching setting and Meta shows a shorter screen. Each configuration must hold exactly the permissions above. Without one, Selestial asks by permission name.

---

## The review package

### Demo workspace for the reviewer

- A Selestial company named "Meta review", on the Operate plan, with one Owner sign-in made only for Meta. Give Meta that email and password in the submission form, never in a document.
- A Facebook Page and ad account you own, one leads campaign (paused is fine), one Instant Form with a tick box for texts, and one published booking page.
- Connect nothing beforehand: the reviewer has to see the sign-in.

### How the reviewer gets there

1. Go to `https://app.selestial.io/login` and sign in.
2. Open **Marketing** in the menu, then **Results**, then **Ad accounts**.
3. Everything about Meta is on that page.

### What to write for each permission

| Permission | Paste this |
| --- | --- |
| `ads_read` | Selestial is software that cleaning companies run their business on. The company's owner connects their own ad account so they can see each campaign's spend, clicks and results beside the bookings and payments in their own records. We read campaigns and insights. We change nothing. |
| `pages_show_list` | Needed by leads_retrieval. The owner chooses which of their Pages Selestial receives leads from. |
| `pages_read_engagement` | Needed by leads_retrieval. We show the Page's name so the owner can check they chose the right one. |
| `pages_manage_metadata` | We subscribe the chosen Page to the leadgen webhook so a new lead reaches the owner's sales inbox within a minute, and unsubscribe it when they disconnect. We change no other Page setting. |
| `pages_manage_ads` | Required to list the Page's Instant Forms (`leadgen_forms`), so the owner can say what each form's questions mean. In this capability Selestial does not create or change ads. |
| `leads_retrieval` | We are the CRM the advertiser authorized. When someone submits the advertiser's Instant Form, we read that lead and show it to the advertiser's own staff so they can reply to the request. We don't sell, combine or share leads. |

### Recording

Meta's rules, read December 28, 2026 (App Review › Submission guide › Screen recordings):

- **No voice.** "Omit audio; our reviewers will not listen to it." Use captions on the screen.
- 1080p or better, a browser window 1440 wide or less, a large mouse pointer, English.
- Start **signed out** of Selestial and show signing in. Then show the whole Meta sign-in and permission screen.
- Show the permission being used: what it brings in and what Selestial does with it. One recording can cover several permissions.
- It has to be the real app and the real Meta screens. A mock-up or sample data isn't a recording of the app.
- **Request advanced access** stays grey until Meta has logged one successful call with that permission in the last 30 days. That can take 2 days. Connecting your own ad account makes one.

**For `ads_read` only (about 90 seconds):**

| | Do | Caption |
| --- | --- | --- |
| 1 | Signed out, open `https://app.selestial.io/login` and sign in | A cleaning company's owner signs in to Selestial. This sign-in doesn't use Facebook. |
| 2 | Marketing › Results › Ad accounts | The owner opens Ad accounts to connect their own Meta ad account. |
| 3 | Press **Connect an ad account** | "Connect an ad account" opens Facebook Login. |
| 4 | Meta's screens, every one, slowly | The owner reviews the ads_read permission and allows it. |
| 5 | Choose the ad account, press **Connect, read only** | The owner chooses which ad account Selestial may read. |
| 6 | Ad results says **Working** | Selestial can now read this account. It cannot change ads or spend money. |
| 7 | **Meta campaigns**, follow one, open it | ads_read supplies the campaign's name, status, spend, impressions and link clicks. |
| 8 | Point at Spent, then What it costs you | The owner sees what the campaign cost beside their own inquiries, bookings and payments. |

On the `ads_read` form, tick only **"Provide API access to your ad performance data for use in custom dashboards and data analytics."** Leave the one about sending web events until conversion feedback is on and can be shown.

**For form leads, add:**

9. Press **Connect a Page**. Show Meta's screens in full. Choose the Page and show its name. *(pages_show_list, pages_read_engagement)*
10. On **Lead forms**, show **Listening** *(pages_manage_metadata)* and the list of forms *(pages_manage_ads)*. Match the questions and save.
11. Submit the form from the ad preview on a phone. Show the lead appear, then open it in Sales. *(leads_retrieval)*
12. Open the menu beside Instant Form leads, press **Disconnect**, and show the message about what stays.

Use a real submission from your own phone in step 11. The testing tool's lead isn't filed as a person, so it doesn't show what a reviewer needs.

### Data handling, for the questionnaire

- **Kept:** what the person typed, the lead, form, campaign, ad set and ad numbers, when it arrived, and the permission wording they ticked. Daily totals for the ad account. The name and Meta user number of the person who connected.
- **Where:** Selestial's backend at Convex. Access tokens are encrypted with a key held only on the backend, never shown on a screen, in a log or in an export.
- **Who sees it:** the company's own staff. Meta's lead isn't used for any other company.
- **How long:** delivery records are cleared after 90 days once settled. Inquiries stay until the company deletes the client or the company.
- **Deletion:** removing the app in Facebook, or asking for deletion there, ends every connection that person made and erases their name and number. Meta gets a confirmation code and a status page. A person who filled in a form asks the company, or uses `https://www.selestial.io/privacy/requests`.

### Keep as evidence

Screenshots, dated, of: Business Verification, each permission's access level, the Webhooks page with `leadgen` on, the redirect list, one outside company's `end_to_end: ok`, and Meta's approval emails. Until those exist, `04-meta-ads.md` keeps every row at "unverified".

---

## Settings on the backend

Set in Convex, per deployment. Never in Vercel, never with a `NEXT_PUBLIC_` name.

| Name | Secret | Needed for | Default |
| --- | --- | --- | --- |
| `META_MARKETING_APP_ID`, `META_MARKETING_APP_SECRET` | The second is | Everything, as a pair | Falls back to the pair below only when neither is set |
| `META_APP_ID`, `META_APP_SECRET` | The second is | Everything, if there's no Marketing pair | none |
| `META_MARKETING_GRAPH_VERSION` | No | Moving to a newer Graph version | `v27.0` |
| `MAILBOX_TOKEN_KEY` | Yes | Encrypting access. Already set for mailboxes | none |
| `APP_ORIGIN` | No | Coming back from Meta | none |
| `META_WEBHOOK_VERIFY_TOKEN` | Yes | Form leads | none: leads stay off |
| `META_LEAD_CAPTURE` | No | Form leads | **off** |
| `META_CONVERSION_FEEDBACK` | No | Conversion feedback | **off** |
| `META_ADS_MANAGEMENT` | No | Paid campaigns | **off** |
| `META_MARKETING_LOGIN_CONFIG_REPORTING`, `_LEADS`, `_CONVERSIONS`, `_ADS` | No | Optional login configurations | none |

A switch is on only when it says exactly `on`. **Never** point any of these at `META_PIXEL_ID`, `NEXT_PUBLIC_META_PIXEL_ID` or `META_CONVERSIONS_API_ACCESS_TOKEN`: those are Selestial's own advertising (`meta-conversions.md`).

The sandbox deployment `terrific-avocet-835` forwards its webhooks and sign-ins to production, so real Meta can't be tested there. Use its simulated Meta (`06-meta-demo.md`).

## Is it healthy?

Run `marketingSetupCheck:run`. `metaSteps` answers six questions separately for each capability: `configuration`, `provider`, `permissions`, `assets`, `subscription` (leads only), `end_to_end`. **A correct app secret proves only the first two.** It prints counts and setting names, never a secret, a person or a company.

| It says | Means | Do |
| --- | --- | --- |
| `configuration: off` | The switch isn't `on` | Nothing, unless you want it |
| `provider: failing` | Meta refused the app | Check the ID and secret are from the same app |
| `permissions: failing` | People sign in but Meta doesn't give them everything | App Review isn't finished for that permission |
| `subscription: missing` | The app isn't listening for leads | Step 8 |
| `subscription: failing` | The app sends leads to another address, or some Pages stopped sending | Fix the address, then ask the Owner to press Check again |
| `end_to_end: unproven` | Nothing real has gone through | Step 5 or 9 |
| "N leads need someone" | A lead couldn't be read after every retry | The company sees them under Lead forms |

## Undoing each step

| To stop | Do this | What happens |
| --- | --- | --- |
| New leads, everywhere | `META_LEAD_CAPTURE` to `off` | Notices are acknowledged and held; reading stops. Turn it on within 90 days and they go to Sales within the hour, for a person to answer |
| Leads, in Meta | Webhooks › Page › unsubscribe `leadgen` | Meta stops sending. CSV works |
| Conversion feedback | `META_CONVERSION_FEEDBACK` to `off` | Nothing more leaves. Meta keeps what it has |
| Paid campaigns | **First** press Stop advertising in each company and see each one paused. Then `META_ADS_MANAGEMENT` to `off` | Turning the switch off doesn't pause ads already running |
| Everything | Clear the app secret | Every read and write stops. Ads already running in Meta keep running |
| A leaked secret | App settings › Basic › Reset app secret, then update the backend | Meta ends the old one at once. Set the new one straight away; if connections then say Access lost, Owners reconnect |
| A redirect or webhook address | Delete that line in the Meta app | Sign-in or delivery stops at once |

## Where this came from

Read on December 27, 2026, all at developers.facebook.com: Graph API changelog and v27.0 (released November 4, 2026); Marketing API v27.0 changelog; Permissions Reference; Marketing API › Authorization (which renames Standard and Advanced to Limited and Full Access); Lead Ads › Quickstart for webhooks, Retrieving, Testing and Troubleshooting, Create; Page `subscribed_apps` and `leadgen_forms`; Webhooks › Getting Started; Facebook Login for Business; Data Deletion Callback; Deauthorize Callback; Insights and best practices; Conversions API › Conversion Leads payload, Server Event parameters, Get Started; Idempotent Requests; Special Ad Categories; Error Reference.

Menu names in Meta change often. If a name here doesn't match, trust the screen and correct this page.
