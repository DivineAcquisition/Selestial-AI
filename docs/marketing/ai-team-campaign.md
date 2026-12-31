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
| `access.selestial.io/recruiter` | The Recruiter-only offer: start free while one of the 15 places is left, then paid. No call is offered (December 22, 2026) | Online start |
| `access.selestial.io/founding` | Founding Access, kept at its own path (no longer the root) | — |
| `www.selestial.io/demo/confirmed` | **The one pre-call page** for every booking, GHL or iClosed | — |

`access.selestial.io` sends anything else (legal pages, sign-up, `/demo/confirmed`) to the host that serves it;
`www.selestial.io/recruiter` and `/ai-team` redirect to the access host. **This needs `FOUNDING_ORIGIN=
https://access.selestial.io` in Vercel production.** Without it the access host isn't recognised and serves a
copy of the main site, which is what it did on December 2, 2026. Set in production on December 2, 2026.

## Two separate experiences

| | `/ai-team` (new campaign page) | `/demo/confirmed` (existing pre-call page) |
|---|---|---|
| For | Cleaning company owners who haven't booked | People who have booked |
| Video | The five-minute demo film, the same file as `/demo` (`AI_TEAM_VSL`, also what "Watch Demo" opens on the main site), and further down the 5:26 sales video, Wistia `5lrpfxz8cn` (`AI_TEAM_WALKTHROUGH`) | The Wistia pre-call video `liyugmddy3` (`DEMO_WELCOME_VIDEO`) |
| Calendar | iClosed, always | None |
| Booking details | — | iClosed's call-details widget (iClosed bookings) and Selestial's appointment card (webhook-verified) |

The pre-call video is never used on `/ai-team`. Until the campaign video is supplied, `/ai-team` shows an
"Walkthrough video coming soon" preview panel (the agents, no play button).

## The campaign page

One goal: a booked call. Compact header (logo + **Map Out My AI Team**). Since December 8, 2026 the hero runs, in
the owner's order: qualifier badge (`QUALIFIERS` / `ACTIVE_QUALIFIER`, one constant to swap), headline, **the VSL
right under the headline**, subhead, CTA, supporting line, proof strip (product facts only). Straight after
the hero comes the booking section (moved up from the end of the page on December 22, 2026): what the working session
covers, the three questions to think about, and the Cal.com calendar. Then the approved
customer story (`CASE_STUDY`, hidden when `approved` is false; its 9:16 testimonial loads only near the screen),
capacity, four example workflows, the longer sales video (`WALKTHROUGH`, loaded only near the screen), control, setup
(the timeline is agreed on the call: nothing in the code commits to one), questions, and a closing banner with the same
button (`FINAL`). Every **Map Out My AI Team** button scrolls to the calendar itself (`#book-calendar`, inside the
`#book` section, whose words come first on phones) without a route change or a new history entry, and moves focus to the
calendar heading.
On phones a sticky button appears only when neither the hero, the booking section nor the final CTA is on screen,
so it never covers the calendar; it sits above the safe-area inset and hides while the cookie notice is open.
No site navigation; footer keeps Privacy, Terms, Cookies, Security, Contact and Cookie preferences. The page is
`noindex, follow` (a paid landing page) and listed in the consent allow-list (`src/lib/consent/pages.ts`).

**Positioning (December 12, 2026).** The qualifier reads "For cleaning companies with 3–15 cleaners" (one line on a
360px phone), and the headline is the value proposition, "Grow your cleaning company without becoming responsible
for more of its daily work.", its end (`HERO.highlight`) in violet as on the Recruiter page. A **comparison**
(`COMPARE`, `#compare`) follows the capacity section: the usual software pitch next to the responsibility each agent
takes on, as a real table (stacked rows on phones), naming no other product.

**Holiday offer (until January 31, 2027).** While `api.founding.status` returns `holiday` (the offer runs, the Operate
trial and the early-user price are both on) and an early-user place is left (`src/lib/founding/view.ts`
`holidayFrom`), the access root shows an offer card (`#holiday`, `src/components/holiday/offer.tsx`) after the
customer story: 7-day free trial, then $199/month for 12 months, then $299, the $1.00 card check, places left and the
end date, with **Start your 7-day free trial** (sign-up on the app host with Operate chosen) and "talk first", which
scrolls to the calendar. The hero adds a quiet "Holiday offer" link beside the button. Founding Access (`/founding`)
switches to the same terms: the trial is its one action, the offer card replaces the enrollment card and the claim
form, and the price lines, payment terms, questions and sticky bar say the trial's terms instead of "no trial". Its
"Talk with us" now opens the access host's booking page. Words: `src/lib/holiday/content.ts`. When the offer ends,
both pages read as before with no change. Clicks are analytics only (`ai_team_trial_clicked`,
`founding_trial_selected`); the trial itself is counted on the server (StartTrial).

## Calendar

The access host always uses iClosed (the 7-day switch to GHL was removed on December 2, 2026, at the owner's
request). The main site keeps its GHL calendar at `www.selestial.io/book-a-call`.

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
- **GoHighLevel** (main site) — unchanged: the calendar's redirect opens
  `/demo/confirmed?ghl_contact={{contact.id}}` (docs/sales/demo-confirmed.md). The GHL embed is the same one as
  `/book-a-call`, now with an inline "Try again".
- The Wistia pre-call video keeps the existing player (`src/components/media/welcome-video.tsx`): `player.js` and
  the media's module script loaded once each, never autoplayed, plus a scoped pre-initialization style for
  `wistia-player[media-id='liyugmddy3']:not(:defined)` (swatch, centered, contain, no repeat, 5px blur, 16:9).

## Booking questions and the internal fit score

Defined once in `convex/lib/demo/fit.ts` (`FIT_SCORING_VERSION = "ai-team-fit.v1"`), tested against the four
supplied examples (100, 75, 60, 35). Stored on the booking as stable answer ids, the version, the score, the band
(80–100 strong, 60–79 potential, under 60 focused), flags (**Hiring-focused** for recruiting, **Implementation
review** for 31+ cleaners) and the provider. Missing answers → `complete: false` with `missing`, no score. Staff
see it in HQ › Sales › Booked calls. Never shown to prospects; nobody is refused or redirected.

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

### GoHighLevel setup (optional, main-site calendar)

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
| `ai_team_cta_clicked {position, watched}` | every Map Out My AI Team button (header, hero, compare, walkthrough, control, setup, final, sticky). `watched` is about the film only | No |
| `calendar_engaged {provider, watched}` | the visitor moves into the calendar, once per page view | No |
| `ai_team_calendar_shown / _failed {provider}` | booking section | No |
| `ai_team_video_started / _completed {video}` | both players: `film` under the headline, `walkthrough` further down | No |
| `ai_team_video_progress {video, percent}` | both players, at 25, 50, 75 and 90% watched (skipped parts don't count) | No |
| Booking started | **not measured** — no reliable provider signal | — |
| Pixel `Schedule`, eventID `schedule_<ref>` + `booking_confirmed` | `/demo/confirmed`, only when the calendar's webhook confirmed the booking, within 48 h | **Yes** |

`ref` is a hash of the booking id (never the id). Counted once per browser (localStorage) and once per page load;
Meta deduplicates by event id. Consent-gated tools load on the pre-call page only after the address is clean.
**Not implemented:** a server-side (Conversions API) copy of `Schedule`. The existing outbox (`metaEvents`)
requires a company and an advertising-consent journey, which an anonymous booker doesn't have; adding it needs a
consent record captured at booking time. Lead-score sync back to iClosed/GHL is not implemented either.

## Launch checklist

- [x] Supply the campaign VSL and set `AI_TEAM_VSL` in `src/lib/demo/video.ts` (never `liyugmddy3`): Wistia `5lrpfxz8cn`, December 7, 2026; the product film `aiq17lltt1`, December 22, 2026; the demo film since December 31, 2026, with its thumbnail and captions beside it in `public/videos/`.
- [x] Set `FOUNDING_ORIGIN=https://access.selestial.io` in Vercel production (December 2, 2026).
- [ ] iClosed steps 1–5 above; `ICLOSED_WEBHOOK_SECRET` on Convex.
- [ ] Optional: GHL questions and webhook body, to score main-site bookings too.
