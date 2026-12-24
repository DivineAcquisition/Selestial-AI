# Retiring GoHighLevel from Selestial's own acquisition

> **Decided December 24, 2026:** the owner no longer uses GoHighLevel as Selestial's CRM. "Retired" is now the default, so
> nothing is sent to it unless staff press "Undo". Its own workflows can only be switched off inside GoHighLevel.
>
> Before that: on December 23, 2026 GoHighLevel still owned Selestial's prospect pipeline and sales
> follow-up, and Cal.com (not iClosed) books the calls. This page is the plan if that changes; see
> `docs/sales/message-ownership.md` for who sends what now.

Selestial is the system of record for its own prospects. iClosed books calls and sends confirmations and
reminders; Growth (HQ › Sales) owns nurture, call prep, recovery, post-call and customer journeys. GoHighLevel is
no longer needed internally.

**Not affected:** customers' own HighLevel integrations (the Selestial HighLevel app, `convex/highlevel*.ts`,
`/webhooks/highlevel`, `/oauth/highlevel/callback`, Settings › Integrations › HighLevel in a company). They are a
separate system and nothing below touches them.

## What already changed in the code

- `/book-a-call` shows the iClosed scheduler (`src/components/marketing/book-call-calendar.tsx`); the GoHighLevel
  embed is removed. UTM parameters and the referrer travel through iClosed's widget script; iClosed's redirect
  opens `/demo/confirmed`.
- Old `ghl_contact` links on `/demo/confirmed` keep working, and `/webhooks/ghl` still accepts deliveries from the
  old calendar, so bookings made before the switch are honoured.
- Historical GoHighLevel ids (`ghlContactId`, `ghlOpportunityId`) stay on every prospect and survive merges.
- With GoHighLevel retired in Growth settings, `queueSync` (`lib/prospects/records.ts`) queues nothing for GoHighLevel.
- Selestial's legacy prospect messages (`prospectMessages`) never had a live sender (they ended as dry runs or
  "no sender"). A published, enabled "Paid customer setup" journey supersedes the legacy `paid_onboarding` message,
  and retiring GoHighLevel settles every still-scheduled legacy message as skipped. Nothing is sent twice.

## The cutover, in order

Do this in a quiet hour, as an admin with a fresh second factor. Nothing here contacts a prospect.

1. **Check bookings work on iClosed.** Book a test call on `https://www.selestial.io/book-a-call` with a test
   address (`…@example.com` is refused by some calendars; use a team inbox alias). Confirm it appears in Staff ›
   Growth › Pipeline under "Call booked" and in Settings › Bookings (booking health shows the webhook verified).
   Cancel it in iClosed and confirm the stage moves to "Call cancelled".
2. **Turn off GoHighLevel's own messages first.** In the GoHighLevel sub-account that owned the demo calendar:
   deactivate every workflow and campaign that texts or emails demo bookings (confirmations, reminders, no-show,
   nurture). iClosed now sends confirmations and reminders; Growth sends the rest. This is the step that prevents
   double sends from GoHighLevel's side, and only a person in GoHighLevel can do it.
3. **Retire the calendar.** Remove the calendar from any page or link still pointing at it (ads, email signatures,
   Loom descriptions, the Facebook group's pinned post). Leave the calendar itself in place for a couple of weeks so
   that people holding old links can still book; its bookings still reach `/webhooks/ghl`.
4. **Seed and review journeys.** HQ › Sales › Journeys › "Add the templates". Read each one, edit the wording,
   publish. Leave them **off** or in **dry run**.
5. **Dry run a week.** Set Growth to dry run (Settings › Automation) and the journeys you want to dry run. Each message is
   recorded with its checks on the contact and the journey, and never sent. Fix what reads wrong.
6. **Retire GoHighLevel in Growth.** HQ › Sales › Settings › Bookings and GoHighLevel, type RETIRE and choose "Retire GoHighLevel for Selestial". This
   closes open sync jobs, settles scheduled legacy messages as skipped, and stops new sync. It is audited and
   reversible ("Undo: sync to GHL again") if something was missed.
7. **Set up the Growth sender** (docs/growth/00-architecture.md, "Sender identity"): `GROWTH_EMAIL_FROM`,
   `GROWTH_REPLY_DOMAIN`, `GROWTH_SMS_FROM`, `GROWTH_SMS_PROFILE_ID` in the Convex production environment. Settings ›
   Acquisition sender shows "ready" for each. Send yourself a text and an email from a test contact and reply to both: the
   replies land on the thread.
8. **Go live deliberately.** Settings › Automation › Live, type SEND. Then set each journey you trust to Live. Live sends
   only when both are live. The header's Stop button holds everything at once if anything looks wrong.
9. **Later (optional):** remove `GHL_PRIVATE_INTEGRATION_TOKEN` and `GHL_LOCATION_ID` from Convex once no sync is
   wanted, and close the GoHighLevel sub-account when its old links have aged out. Keep a CSV export of it first.

## Rolling back

Settings › Bookings and GoHighLevel › "Undo: sync to GHL again" turns the GoHighLevel outbox back on (audited). Skipped legacy
messages stay skipped: they are out of date, and re-sending them would be a second message. Re-enable GoHighLevel's
own workflows only if Growth's journeys are off, never both.
