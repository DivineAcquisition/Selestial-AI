# /ai-team: the AI team booking campaign, and the pre-call page update

Built December 2, 2026. Code: `src/app/ai-team/page.tsx`, `src/components/campaign/*`, `src/lib/campaign/*`,
`convex/lib/demo/fit.ts`, `convex/lib/demo/iclosed.ts`, `convex/demoBookings.ts` (`iclosedReceived`),
`convex/http.ts` (`/webhooks/iclosed`), `src/app/demo/confirmed/page.tsx`, `src/components/demo/confirmed.tsx`.

Screenshots: `docs/screenshots/ai-team/` (taken in a sandbox where iClosed's script couldn't load, so the
calendar shows its failure state with "Try again").

## Hosts (decided December 2, 2026)

| Address | Shows | Calendar |
|---|---|---|
| `www.selestial.io/` and every main-site page | The main site | Buttons go to `www.selestial.io/book-a-call`: the **GHL** calendar |
| `access.selestial.io/` | The Meta ads platform page (`/ai-team`), with Meta's disclaimer in the footer | Embedded **iClosed** |
| `access.selestial.io/book-a-call` | The access booking page (`/ai-team/book`) | **iClosed** |
| `access.selestial.io/recruiter` | The Recruiter-only offer; its "Book a call" goes to `access.selestial.io/book-a-call` | iClosed |
| `access.selestial.io/founding` | Founding Access, kept at its own path (no longer the root) | — |
| `www.selestial.io/demo/confirmed` | **The one pre-call page** for every booking, GHL or iClosed | — |

`access.selestial.io` sends anything else (legal pages, sign-up, `/demo/confirmed`) to the host that serves it;
`www.selestial.io/recruiter` and `/ai-team` redirect to the access host. **This needs `FOUNDING_ORIGIN=
https://access.selestial.io` in Vercel production.** Without it the access host isn't recognised and serves a
copy of the main site, which is what it did on December 2, 2026.

## Two separate experiences

| | `/ai-team` (new campaign page) | `/demo/confirmed` (existing pre-call page) |
|---|---|---|
| For | Cleaning company owners who haven't booked | People who have booked |
| Video | The campaign sales VSL (`AI_TEAM_VSL`, **not supplied yet**) | The Wistia pre-call video `liyugmddy3` (`DEMO_WELCOME_VIDEO`) |
| Calendar | iClosed for 7 days after launch, then the existing GHL calendar | None |
| Booking details | — | iClosed's call-details widget (iClosed bookings) and Selestial's appointment card (webhook-verified) |

The pre-call video is never used on `/ai-team`. Until the campaign video is supplied, `/ai-team` shows an
"Walkthrough video coming soon" preview panel (the agents, no play button).

## The campaign page

One goal: a booked call. Compact header (logo + **Build My AI Team**), hero, then the VSL and the calendar side by
side from 1280px (`xl`), stacked below that (video first). Every **Build My AI Team** button scrolls to the
booking section (`#book`) without a route change or a new history entry, and moves focus to the calendar heading.
On phones a sticky button appears only when neither the hero, the booking section nor the final CTA is on screen,
so it never covers the calendar; it sits above the safe-area inset and hides while the cookie notice is open.
No site navigation; footer keeps Privacy, Terms, Cookies, Security, Contact and Cookie preferences. The page is
`noindex, follow` (a paid landing page) and listed in the consent allow-list (`src/lib/consent/pages.ts`).

## Calendar switch

Settings on the **web app (Vercel)**, server-side only:

| Setting | Meaning |
|---|---|
| `AI_TEAM_LAUNCH_AT` | The production launch, ISO 8601 with `Z` or an offset, e.g. `2026-12-07T14:00:00Z`. **Not set yet: launch dependency.** Until it is set, iClosed is shown and no timer runs. |
| `AI_TEAM_CALENDAR_CUTOVER_AT` | Optional explicit cutover. Default: launch + 7 days. |
| `AI_TEAM_CALENDAR_PROVIDER` | `iclosed`, `ghl` or `auto` (default). Forces a provider for everyone: rollback. |
| `?calendar=iclosed\|ghl` | Outside production only (`VERCEL_ENV` ≠ `production`): forces one for that visit, for testing. |

The server decides per request (`dynamic = "force-dynamic"`). The browser keeps the decision for the tab
(`sessionStorage`); a tab that began on iClosed before the cutover keeps iClosed for up to 2 hours after it, so a
refresh mid-booking doesn't swap calendars. New visits after the cutover get GHL. Only one provider is mounted.

## iClosed embed (verified against `https://app.iclosed.io/assets/widget.js`, December 2, 2026)

- The script is loaded once per document (`src/components/campaign/iclosed-widget.tsx`). It turns each
  `.iclosed-widget` / `.call-details-widget` without `data-processed` into an iframe, and re-scans on DOM changes
  and history changes by itself, so remounts and client navigation work without re-adding the script.
- The iframe address = `data-url` + **the parent page's whole query string** + `referrerUrl` (the parent's full
  address). So nothing private may be in the address when a widget is created (see the pre-call page below).
- Height: iClosed posts `iclosed.widget_height`; widget.js (origin-checked) sets the container height. We reserve
  620px (scheduler) / 340px (details) and never read the iframe.
- Consent: we set `window.t` / call `window.iClosedSetConsent({ i: analytics, o: advertising })` from the
  visitor's choice. widget.js forwards `_fbp`/`_fbc` to iClosed only when advertising is allowed.
- iClosed sends the parent page **no booking-completed message**. "Booking started" is therefore not measured,
  and the page can't confirm a booking inline by itself; see "Confirmation" below.
- Each remount adds one more `message` listener inside widget.js (provider code); old ones ignore messages from
  frames that no longer exist. Harmless, but noted.

## Confirmation and the pre-call page

- **iClosed** — set the event's confirmation page to **External URL**
  `https://www.selestial.io/demo/confirmed` with **parameter forwarding ON**. iClosed then opens it in the parent
  tab (`openInParentTab`) with its booking parameters. The server keeps only iClosed's opaque ids and event times
  (`previewId`, `invitee_uuid`, `event_type_uuid`, `event_type_name`, `event_start_time`, `event_end_time`,
  `timeZone`, `language`, `link_prefix`, `assigned_to`, `closer_id`), **drops the invitee's name, email, phone and
  answers**, issues a confirmation key for `icl_<previewId>` and redirects to
  `/demo/confirmed?<kept>&icl=1#<key>`. The page removes the key at once, lets iClosed's call-details widget read
  the query, then removes the query too. The context is kept for the tab so a refresh shows the widget again.
  If iClosed hides the widget (`widget:hide`) or it fails, the page says the details couldn't load and points to the
  confirmation email; it never claims a booking itself.
  *Alternative:* keep iClosed's own confirmation page inside the embed (inline confirmation on `/ai-team`). Then
  nobody reaches the pre-call page automatically and no browser conversion is counted; only the webhook records
  the booking. We recommend External URL.
- **GoHighLevel** (after cutover) — unchanged: the calendar's redirect opens
  `/demo/confirmed?ghl_contact={{contact.id}}` (docs/sales/demo-confirmed.md). The GHL embed is the same one as
  `/book-a-call`, now with an inline "Try again".
- Old iClosed bookings keep working after the cutover: the pre-call page handles iClosed parameters whatever
  the campaign currently shows.
- The Wistia pre-call video keeps the existing player (`src/components/media/welcome-video.tsx`): `player.js` and
  the media's module script loaded once each, never autoplayed, plus a scoped pre-initialization style for
  `wistia-player[media-id='liyugmddy3']:not(:defined)` (swatch, centered, contain, no repeat, 5px blur, 16:9).

## Booking questions and the internal fit score

Defined once in `convex/lib/demo/fit.ts` (`FIT_SCORING_VERSION = "ai-team-fit.v1"`), tested against the four
supplied examples (100, 75, 60, 35). Stored on the booking as stable answer ids, the version, the score, the band
(80–100 strong, 60–79 potential, under 60 focused), flags (**Hiring-focused** for recruiting, **Implementation
review** for 31+ cleaners) and the provider. Missing answers → `complete: false` with `missing`, no score. Staff
see it in Staff › Setup funnel › Demo bookings. Never shown to prospects; nobody is refused or redirected.

### iClosed setup (outstanding, provider-side)

1. **Questions** (event `selestial-built-around-your-cleaning-busine` › Questions): add the three as **required,
   single-select**, with exactly this wording (the reader matches wording exactly, ignoring case and punctuation):
   - *What takes the most time away from running and growing your cleaning business?* — Following up with leads
     and quotes **25** · Recruiting and onboarding cleaners **15** · Scheduling cleaners and finding coverage **25** ·
     Handling customer messages and requests **20** · Getting customers to book again **20** · I’m handling most of
     this myself **30**
   - *How many cleaners are currently working with you?* — Just me **5** · 1–5 cleaners **30** · 6–15 cleaners **50** ·
     16–30 cleaners **40** · 31+ cleaners **30**
   - *How are you managing your cleaning business today?* — Jobber **20** · Housecall Pro **20** · BookingKoala **20** ·
     ZenMaid **20** · Another platform **20** · Spreadsheets, texts and calendars **15**
   Name, email and company come from the scheduler's own fields.
2. **Lead scoring** (Growth/Business plan): each answer's points as above; **weight 100 on every question** — do not
   also set 30/50/20. No disqualification or routing on score.
3. **Confirmation page:** External URL as above, forwarding ON.
4. **Webhook** (Business/Enterprise, Settings › Developer, beta): URL
   `https://stoic-gazelle-731.convex.site/webhooks/iclosed?key=<ICLOSED_WEBHOOK_SECRET>`, triggers Call booked, Call
   rescheduled, Call cancelled. Set `ICLOSED_WEBHOOK_SECRET` (24+ random characters) on the production Convex
   deployment first. iClosed documents no signature, so the secret in the address is the only proof.
5. **Verify with one test booking** (a Selestial staff address, not a prospect): the webhook's JSON nesting (the
   reader looks at the top level and under `data`, `eventData`, `call`, `eventCall`), that `previewId` equals the
   webhook's call id, which parameters the call-details widget needs (we keep no name/email), and that the External
   URL opens in the top window from the embed.

### GoHighLevel setup (outstanding, before the cutover)

1. Add the same three questions to the demo calendar's form as required single-select custom fields, with the same
   wording and options.
2. In the workflow's Custom Webhook body (docs/sales/demo-confirmed.md), add the three answers keyed by the question
   text (or `time_drain`, `team_size`, `current_system`), e.g.
   `"How many cleaners are currently working with you?": "{{contact.how_many_cleaners…}}"`. Without them the
   booking is stored as **Not scored**; with only some, **Incomplete**.

## Measurement

| Event | Where | Counts as conversion |
|---|---|---|
| PageView + ViewContent(platform) | `/ai-team`, Pixel via `Trackers` | No |
| `ai_team_cta_clicked {position}` | every Build My AI Team button | No |
| `ai_team_calendar_shown / _failed {provider}` | booking section | No |
| `ai_team_video_started / _completed` | once the VSL exists | No |
| Booking started | **not measured** — no reliable provider signal | — |
| Pixel `Schedule`, eventID `schedule_<ref>` + `booking_confirmed` | `/demo/confirmed`, only when the calendar's webhook confirmed the booking, within 48 h | **Yes** |

`ref` is a hash of the booking id (never the id). Counted once per browser (localStorage) and once per page load;
Meta deduplicates by event id. Consent-gated tools load on the pre-call page only after the address is clean.
**Not implemented:** a server-side (Conversions API) copy of `Schedule`. The existing outbox (`metaEvents`)
requires a company and an advertising-consent journey, which an anonymous booker doesn't have; adding it needs a
consent record captured at booking time. Lead-score sync back to iClosed/GHL is not implemented either.

## Launch checklist

- [ ] Supply the campaign VSL and set `AI_TEAM_VSL` in `src/lib/demo/video.ts` (never `liyugmddy3`).
- [ ] Set `AI_TEAM_LAUNCH_AT` in production at launch.
- [ ] iClosed steps 1–5 above; `ICLOSED_WEBHOOK_SECRET` on Convex.
- [ ] GHL questions and webhook body before the cutover.
