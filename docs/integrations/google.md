# Google integrations

One connection **per Google tool** — Drive (with Docs and Sheets), Calendar, Business Profile, Google Ads, and conversion reporting — each started by the Owner from that tool's own card under **Settings › Integrations** (`/app/settings/integrations`); Manage opens the tool inside its card. Conversion reporting is connected inside the Google Ads card. Each tool has its own sign-in, Google account (they may differ), grant (`include_granted_scopes=false`), sealed token, chosen resources and disconnect. Disconnecting a tool revokes at Google only when no other connected tool uses the same Google account, because Google revokes per account, not per tool. Rows from before this change are moved with `npx convex run google:migrateToPerTool`.
It is separate from signing in to Selestial with Google (Clerk). Platform credentials (Maps, Routes,
Gemini, Pub/Sub, the Ads developer token) are Selestial's and never mix with a company's OAuth grant.

## How it works

| Piece | Where |
| --- | --- |
| Connect, incremental consent, partial consent, reconnect, different account, disconnect | `convex/google.ts`, callback in `convex/http.ts` |
| Scopes per feature | `convex/lib/google/features.ts` |
| Token sealing (AES-GCM, bound to the connection) | `convex/lib/recruiter/secrets.ts` (key: `MAILBOX_TOKEN_KEY`) |
| Authorized resources (files, folders, calendars, locations, ad accounts, conversion action), checked with Google | `googleResources`, `convex/googleWork.ts` `verifyResource` |
| Durable jobs: keys, retries with backoff, rate limits, stuck sweep, reconcile-before-retry | `convex/googleWork.ts`, `convex/googleExecutors.ts`, `convex/lib/google/jobs.ts` |
| Drive / Docs / Sheets | `convex/googleDrive.ts` |
| Calendar sync, busy times, watch channels, external-change tasks | `convex/googleCalendar.ts` |
| Business Profile reviews, approved replies, neutral review-request rule | `convex/googleBusiness.ts` |
| Lead forms, Local Services, campaign drafts, conversions (Data Manager) | `convex/googleAds.ts` |
| Drive times and day-plan proposals | `convex/googleRoutes.ts` |
| Gmail push for hiring inboxes; read and send are separate permissions | `convex/recruiterGmailWatch.ts`, `convex/lib/recruiter/gmail.ts` |
| Chat tools | `convex/lib/chat/googleTools.ts` |
| Operator live checks (no secrets printed) | `npx convex run googleChecks:platform` |

Rules that hold everywhere:

- Only the Owner connects, disconnects and chooses resources. Disconnecting cancels queued work, deletes resources and the stored authorization at once, and revokes the grant at Google.
- A feature is on only when all its scopes were granted. Choosing a folder does not share the files in it (drive.file); the page says so.
- Exporting an agreement to Google Docs is a copy and never changes its status.
- Visits are never moved by a Google Calendar change: a task asks a person.
- Events shown from Google (`googleEvents`) are title, place, times and link. Descriptions, guests and attachments are never requested, private events are kept as "Busy", and none of it is given to an AI model.
- **Before release, the owner's decision:** the Privacy Notice says Selestial sees "when chosen calendars are busy". It needs a new version that also says it shows the events on calendars the Owner chooses, and the scope's justification in Google Cloud (OAuth verification) should say the same as the table below.
- Review replies are posted only after an Owner or Manager approves the exact text. Drafts from Chat stay drafts.
- Campaign drafts cost nothing. The Owner approves a draft and budget (created **paused**), and turning it on is a second Owner decision.
- Conversions are sent only with a click id, the Owner's recorded consent basis and a chosen conversion action, once per visit (transaction id = visit id).

## Google Sheets (December 11, 2026)

Settings › Integrations › Google Sheets (`/app/settings/integrations/google-sheets`, `convex/googleSheets.ts`):
"Import business records from a spreadsheet you choose." One-time, reviewed imports only. Nothing syncs and nothing
is written to the sheet.

- **Its own connection.** Feature `sheets` (`convex/lib/google/features.ts`) with the same `drive.file` scope as
  Drive, so its account, reconnect and disconnect are separate from Drive's. Only the Owner connects or chooses
  spreadsheets; Owners and Managers choose the worksheet, preview and import. Tokens stay in Convex.
- **File granted vs worksheet chosen.** Picking a spreadsheet in Google's chooser (Picker, Sheets-only view, one
  file) grants access to that file (`googleSheetSources`). The worksheet (tab) is chosen afterwards in Selestial;
  only that tab is read (`spreadsheets.get` with a field mask, then `spreadsheets.values.get`, GET only).
- **Same import as a CSV.** "Review this worksheet" reads the whole tab once on the server, writes it as CSV and
  adds it to the company's migration as a file with `origin.kind = "google_sheets"`. From there it is the same
  reader, column mapping, duplicate checks, held import, report, undo and history as an upload. Content already
  added (same SHA-256) is refused. Limits match uploads: 2,000 rows, 120 columns, 5 MB.
- **States.** Connected; Reconnect required (Google ended the authorization or not everything was granted);
  Access removed (a chosen spreadsheet was deleted, trashed or unshared — choose it again or remove it);
  Disconnected (chosen spreadsheets are forgotten; imported records and their history stay). Each is on the card
  and the page with its fix.

Production setup for Sheets, beyond what Drive already needs:

1. In the Google Cloud project of `GOOGLE_CLIENT_ID`, **enable the Google Sheets API** (`sheets.googleapis.com`).
   Until it is on, reading a spreadsheet fails with "Reading Google Sheets isn't switched on for Selestial yet".
2. The Picker API key (`NEXT_PUBLIC_GOOGLE_PICKER_API_KEY`) must allow the Google Picker API; no new key is needed.
3. The OAuth consent screen needs no new scope: `drive.file` is already requested for Drive (non-sensitive). If the
   consent screen's scope list was trimmed to what is verified, confirm `drive.file` is on it.
4. No new environment variables.

## Configuration

Convex (per deployment, `npx convex env set NAME value`; never commit values):

| Variable | Unlocks |
| --- | --- |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Connecting Google (and Gmail hiring inboxes) |
| `MAILBOX_TOKEN_KEY` | Storing any Google authorization (32 random bytes, base64) |
| `GOOGLE_ADS_DEVELOPER_TOKEN` (optional `GOOGLE_ADS_API_VERSION`, default `v26`) | Ads accounts, results, Local Services leads, campaign drafts |
| `GOOGLE_MAPS_SERVER_KEY` | Drive times (Routes API). Restrict to the Routes API |
| `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_CLOUD_PROJECT` | Day-plan proposals (Route Optimization API) |
| `GOOGLE_PUBSUB_TOPIC`, `GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT` | Push notifications for Gmail and Business Profile (timers work without them) |
| `GEMINI_API_KEY` | Gemini through the shared AI layer |
| `GOOGLE_OAUTH_REDIRECT_URI` (optional) | Google's return on Selestial's own domain: `https://app.selestial.io/oauth/google/callback`. Needed for Google's app verification. Set it only after that exact address is registered on the OAuth client |
| `PUBLIC_API_ORIGIN` (optional) | The address shown for webhooks and review-copy links. Unset, it is the deployment's own `CONVEX_SITE_URL`. Set `https://api.selestial.io` only once that domain answers `/health` with 200 |

Vercel (public, browser):

| Variable | Unlocks |
| --- | --- |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | Address autocomplete (restrict to Places API (New) and your domains) |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_PICKER_API_KEY`, `NEXT_PUBLIC_GOOGLE_CLOUD_PROJECT_NUMBER` | Google's file chooser (Picker). Required for Drive: with `drive.file`, Selestial can use only files picked in Google's chooser, so without all three Owners can't add any Drive file or folder (the card says it is still being set up). The client id is the same one as `GOOGLE_CLIENT_ID`; the app's origin (`https://app.selestial.io`) must be an Authorized JavaScript origin on that client |

Addresses the deployment computes from `CONVEX_SITE_URL` (also printed by `npx convex run googleChecks:platform`):

- OAuth redirect URI: `GOOGLE_OAUTH_REDIRECT_URI` when set (the site passes `/oauth/google/callback` straight through to the backend, `next.config.ts`), else `<CONVEX_SITE_URL>/oauth/google/callback` — register on the OAuth client.
- Calendar push: `<CONVEX_SITE_URL>/webhooks/google/calendar` — the domain must be verified for the project.
- Pub/Sub push subscription endpoint: `<CONVEX_SITE_URL>/webhooks/google/pubsub` — push with OIDC auth as `GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT`, audience = that URL. Grant `gmail-api-push@system.gserviceaccount.com` and `mybusiness-api-pubsub@system.gserviceaccount.com` publish rights on the topic.
- Lead form webhook: `<CONVEX_SITE_URL>/webhooks/google/leads`, with the key the Owner makes on the page.

Approvals Google requires before these work for customers: OAuth consent screen verification for
sensitive scopes (Calendar, Gmail) and restricted scope review / security assessment for `gmail.readonly`;
Business Profile API access approval; Google Ads access for the Cloud project (Explorer level or above; developer tokens were retired in September 2026);
Local Services Ads API access for the account; Data Manager API access.

## "Google hasn't verified this app"

Google shows that warning, after the account is chosen, to anyone connecting an app that asks for sensitive or
restricted access before Google has reviewed it. Nothing in Selestial's code can remove it; verification does.
Until then an Owner can continue with **Advanced › Go to Selestial (unsafe)** (at most 100 Google accounts in
the app's lifetime), and only if the app's publishing status is **In production**. In **Testing**, only listed
test users get through and their access ends after 7 days.

What Selestial asks for, by connection (`convex/lib/google/features.ts`, `convex/lib/recruiter/gmail.ts`):

| Connection | Scope | Google's class | Why Selestial needs it |
| --- | --- | --- | --- |
| Every connection | `openid`, `email` | Not sensitive | To know which Google account was connected and show it to the Owner to confirm |
| Drive | `drive.file` | Not sensitive | Read only the files the Owner picks, and save photos, agreements and reports to the folder they pick |
| Calendar | `calendar.calendarlist.readonly` | Sensitive | List calendars so the Owner chooses which one Selestial uses |
| Calendar | `calendar.events` | Sensitive | Put visits and interviews on the chosen calendar and keep them up to date; show the events on the calendars the Owner chooses (title, place, times) on Selestial's Calendar to Owners and Managers |
| Calendar | `calendar.freebusy` | Sensitive | Avoid busy times when scheduling; from a calendar chosen only for this, only busy/free is read |
| Business Profile | `business.manage` | Sensitive | Read reviews for the chosen locations and post replies the Owner approves |
| Google Ads | `adwords` | Sensitive | Read results and Local Services leads, and create paused campaigns the Owner approves |
| Booked-job reporting | `datamanager` | Check the console | Tell Google Ads which ad clicks became booked visits, with the Owner's consent |
| Gmail hiring inbox | `gmail.readonly` | **Restricted** | Read applications that arrive in the hiring inbox |
| Gmail hiring inbox | `gmail.send` | Sensitive | Reply to applicants, only when the Owner allows sending |

Steps, in Google Cloud for the project that owns `GOOGLE_CLIENT_ID` (Owner):

1. **Prove the domain.** Google Search Console › add `selestial.io` as a Domain property (DNS TXT record), signed
   in as an Owner or Editor of the Cloud project.
2. **Branding** (Google Auth Platform › Branding): app name **Selestial**, the Selestial logo, a selestial.io
   support email, home page `https://www.selestial.io`, privacy policy `https://www.selestial.io/privacy`,
   terms `https://www.selestial.io/terms`, authorized domain `selestial.io`. The developer contact shown on the
   warning is the address set here.
3. **Return address.** Clients › the web client › Authorized redirect URIs: **add**
   `https://app.selestial.io/oauth/google/callback` (keep the convex.site one until step 4 is done). Then on
   the production backend set `GOOGLE_OAUTH_REDIRECT_URI` to that exact address. The return goes through the
   site to the backend unchanged; `*.convex.site` cannot be verified as yours, so verification needs this.
4. **Audience:** publishing status **In production**.
5. **Data Access:** list exactly the scopes above, each with its reason (the table's last column), and a short
   unlisted video: sign in to Selestial, connect each Google tool, show the consent screen with the app name,
   then show where each permission is used in the app.
6. **Privacy policy:** it must say that use of information received from Google APIs follows the Google API
   Services User Data Policy, including the Limited Use requirements. Draft wording waits for the Owner's
   approval (it changes the published notice).
7. **Submit for verification.** Sensitive scopes usually take days to a few weeks. `gmail.readonly` is
   restricted: it also needs a yearly independent security assessment (CASA) before Google approves it.

Consider a **second Google Cloud project and OAuth client for the Gmail hiring inbox** only, so Calendar,
Drive, Business Profile and Ads can be verified quickly without waiting on Gmail's security assessment. The
code uses one client today (`GOOGLE_CLIENT_ID`); splitting needs a small change to `convex/lib/recruiter/gmail.ts`.
