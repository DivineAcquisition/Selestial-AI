# Emails and appointment texts around a sales call

Built December 21, 2026. **Everything starts off.** Nothing here has been sent to a real person, and no Cal.com, Resend
or Telnyx setting was changed. Previews with made-up people: `docs/sales/demo-follow-up/`.

A cleaning company owner books a Selestial sales call on Cal.com. *Selestial* tells them when and where. *Malik @
Selestial* writes one short note about what they said they want help with, and after the call one note that fits what
happened. This is Selestial's own sales funnel only: cleaning appointments, interviews, partner calls and customer
campaigns never enter it.

Code: `convex/demoSequence.ts` (sending), `convex/demoFollowUp.ts` (staff), `convex/demoTexts.ts` (text permission),
`convex/demoResearch.ts`, `convex/lib/demo/answers.ts`, `convex/lib/demo/sequence/*`, `convex/lib/demo/research/*`,
`src/components/hq/sales/demo-follow-up.tsx`, `src/components/hq/sales/demo-call.tsx`. Staff screen: HQ › Sales › Booked calls.

## How it works

1. A **signed** Cal.com delivery reaches `POST /webhooks/cal`. Nothing else starts a message: not the redirect, a page
   refresh, a booking still "confirming" or an ad event. The Meta "Schedule" tracking is separate and unchanged.
2. The event type and host are checked against the server's lists. The event's title is never read.
3. One *chain* is made per booking. A reschedule keeps the chain (Cal.com gives the booking a new id); its steps are
   planned for the new time and the old ones closed.
4. Each *step* is one message, with one key per booking, kind and appointment time. The same delivery twice, two
   workers at once or a retry can't make a second one.
5. A step is checked again when it is due (below), sent, and its receipt recorded.

| Message | From | When | Not sent when |
|---|---|---|---|
| Confirmation | Selestial | At once | Cal.com owns it |
| Prep note | Malik | 10 minutes later, 8 am to 6 pm their time | Less than 2 hours would be left |
| Day before | Selestial | 24 hours before | Booked less than 36 hours ahead, or within 3 hours of the prep note |
| Join | Selestial, email **or** text | 15 minutes before | Booked or moved less than 60 minutes ahead; no meeting link (staff get a task) |
| New time | Selestial | At once, for the latest time only | Cal.com owns it |
| Canceled | Selestial | At once | Cal.com owns it |
| Recap | Malik | When Malik approves it; due 30 minutes after the call notes are written | Not approved |
| Missed call | Malik | Once staff record that the attendee didn't come | Outcome unknown, or Malik missed it (a task instead) |
| Check-in | Malik | 2 business days after the recap | Off by default; nothing specific was shared, or a next step was agreed |

A step whose time has passed is closed and never sent late. A cancellation closes everything. A reply cancels Malik's
open notes and gives staff a task; asking to cancel or move also holds the reminders until a person settles it.

## Booking questions

The live event (read December 21, 2026 from its public page) asks:

| What | Cal.com identifier | Choices |
|---|---|---|
| Company | `What-s-your-cleaning-company-called` | Text |
| Team size | `How-many-cleaners-currently-work-with-you` | Just me, 2–5, 6–15, 16–30, 31+ |
| Tools | `What-do-you-currently-use-to-manage-the-business` | Jobber, HouseCall Pro, BookingKoala, Spreadsheets/texts, No system yet, Other |
| Wants help with | `What-would-you-most-like-help-with` | Following up with leads, Hiring cleaners, Scheduling and cleaner confirmations, Keeping customers, Bringing our operations together |

"Hiring cleaners" used to match nothing, because the code knew only the site's own words for it. Each question is now
found by its identifier, then by its known wording. An answer's meaning is looked up only for the right question, so
"Hiring" typed as a company name changes nothing. `DEMO_CAL_FIELDS` (JSON) adds identifiers without a deploy, for
example `{"interest":["What-would-you-most-like-help-with","new-id"],"smsOptIn":["text-me"]}`.

A staff correction beats the choice on the confirmation page, which beats the booking form. Two different answers on
one form use none: the note goes out neutral and staff get a task. A reschedule without answers keeps the good ones.
Every change is on the booking's history. Answers never reach public queries, addresses, analytics or logs.

## Copy

`convex/lib/demo/sequence/copy.ts` holds every word. To redraw the previews after a change:

```bash
node scripts/demo-email-previews.mjs
```

The recruiting video line is left out until staff save a link that opens without signing in. No link was provided.

## At the moment of sending

In one transaction, right before each send: the mode, who owns this message, the event and host lists, the booking's
current state and time, whether it was booked after this was turned on, whether it is still useful, the Growth emergency
stop, any hold or pause, suppressions and opt-outs, whether they are already a customer or in another Growth
conversation, their local hour, and the audience. "Unsubscribe" stops Malik's notes; appointment emails still go. A
bounce or complaint stops both, and nothing goes around a provider's own suppression.

A send with no answer is asked about once more under the same provider key, which returns the first result and never
repeats it. After that it stays *unconfirmed* for a person, and is not retried or sent another way.

## Company research

Off by default. After a confirmed booking, in the background, Selestial may read the company's own site: the website
staff hold, or the domain of a business email address. At most 4 pages in 90 seconds, obeying robots.txt; a site is kept
for 7 days, and job listings are read again. The site must name the same company. With no site, `DEMO_RESEARCH_SEARCH=on`
allows up to 2 searches by company name and the city *they gave*; two similar companies stop there for staff to pick.
Only the company name and that city are ever searched.

Page text is never copied into an email. A small set of rules recognizes a fact, and each fact has one fixed sentence,
question and offer (`observe.ts`). Choices in the staff screen: *Not read*; *Read, and used only once approved*; *Read,
and used with approved sentences*. A researched note takes the prep note's place. If nobody approves it in time, the
booking-only note goes. The staff card shows each fact, its page, when it was checked, and what to ask on the call.

## Appointment texts

Off, and **blocked** today. The staff screen lists each missing item. What was found on December 21, 2026:

- No Telnyx number may carry these texts. Selestial's registered campaign covers sign-in codes and account notices only,
  and its numbers are on that profile. A cleaning company's number, the sign-in number and the Growth number are refused.
- The booking form has no text permission checkbox, so permission can only come from the optional, unticked box on the
  confirmation page. That box appears only when a text could really follow.

Permission is for one booking and one number, which must be the number they booked with. The appointment email still
goes; a join text takes the place of the join email, never both. If a carrier reports a final failure, one email
goes instead, if there is time. Texts go 9 am to 7 pm their time. STOP, HELP and START are answered. "Cancel my
appointment" holds the reminders for a person; the single word CANCEL counts as STOP, as carriers require, and
staff get a task. A number with several bookings goes to staff to match.

## What it counts

Over 90 days, without test bookings: booked, attended, didn't come, canceled, moved, replied, became customers, by what
they wanted, where they came from and which 15-minute reminder they got. Show rate = attended ÷ (attended + didn't
come), next to the share of calls whose outcome was recorded. The groups aren't an experiment: a gap isn't a cause.

Messages, replies, research and text permission are deleted 180 days after the call, or at once by an administrator.

## Who sends confirmations and reminders today

| Source | State |
|---|---|
| Cal.com's own emails and calendar invite | **Sending today.** Owns every appointment message until moved |
| Cal.com Workflows | None on the event's public data. Account and team workflows aren't public: check |
| GoHighLevel calendar and workflows | Historical calendar. Its workflows live outside this repository: check they are off for this event |
| iClosed | No longer the booking calendar; its webhook is kept for late retries: check its emails are off |
| Growth journeys (booked, canceled, no-show, call completed) | Exist in the app, not live. A Cal.com booking doesn't enter a person into them |
| Older acquisition messages (`prospectMessages`) | Not live (`ACQUISITION_MESSAGES_LIVE`) |

Cal.com's calendar invite stays the only one. Selestial never makes a second calendar event.

## Turning it on

Settings, all on the Convex deployment. Names only here; values never go in this repository.

| Setting | What it is |
|---|---|
| `CAL_WEBHOOK_SECRET` | Already used. Signs `/webhooks/cal` |
| `DEMO_CAL_EVENT_TYPE_IDS` | Sales call event types. The live event's id is `8042903` |
| `DEMO_CAL_ORGANIZERS` | Who hosts them: id `3516088` or username `malik-sannie-sfhzzi` |
| `DEMO_CAL_FIELDS` | Optional: more question identifiers (above) |
| `DEMO_SEQUENCE_SENDING` | `on` lets live mode really send. Leave unset until step 6 |
| `DEMO_SEQUENCE_TEST_INBOX`, `DEMO_SEQUENCE_TEST_HANDSET` | The one internal inbox and phone used for tests |
| `DEMO_FOUNDER_EMAIL_FROM` | Malik's sending address: `malik@selestial.io`, chosen by the owner. Set in production on December 24, 2026 |
| `DEMO_HOST_EMAIL` | Malik's own address: copied (CC) on every email Selestial sends about a booking, and told when something is waiting. After a bounce that may be his copy, the rest of that booking's emails go to the person alone |
| `NOTIFY_EMAIL_FROM`, `PLATFORM_REPLY_TO`, `GROWTH_REPLY_DOMAIN` | Already used: Selestial's sender, and the domain replies come back to |
| `DEMO_RESEARCH_SEARCH` | `on` allows research searches |
| `DEMO_SMS_FROM`, `DEMO_SMS_PROFILE_ID` | The dedicated number and its own messaging profile |
| `TELNYX_API_KEY`, `TELNYX_PUBLIC_KEY`, `TELNYX_WEBHOOK_URL` | Already used by texting |

Callback addresses, all existing: Cal.com `/webhooks/cal`, Telnyx `/webhooks/telnyx`, Resend's webhook for receipts and
received email.

### Emails

On December 24, 2026 production got the event, host, Malik's address, the reply domain, and the test and alert inbox
(both `malik@selestial.io`). `DEMO_SEQUENCE_SENDING` is unset, so nothing can be sent. Cal.com's deliveries had all been refused
until that day because its webhook had no secret at all; it now has the one in `CAL_WEBHOOK_SECRET`,
and a booking made and canceled that day each reached production within seconds.

1. In Cal.com, check the webhook sends Booking Created, Requested, Rescheduled, Cancelled and Rejected. Add
   **Booking Location Updated** if offered, so a link added later is picked up.
2. Set the event and organizer lists, `DEMO_HOST_EMAIL` and `DEMO_SEQUENCE_TEST_INBOX`.
3. HQ › Sales › Booked calls › Emails and texts around calls › Switches and checks: choose **Dry run**. Book, move and cancel
   a call as yourself. Read each message under *Answers and messages*. Nothing is sent.
4. Set `DEMO_FOUNDER_EMAIL_FROM` to `malik@selestial.io`. Resend showed selestial.io verified for sending on
   21 December 2026. That day the domain had two DMARC records (`_dmarc.selestial.io`), and mail services ignore
   DMARC when there is more than one: delete one of them first. Replies go to the booking's own reply address, but
   mail someone writes to `malik@selestial.io` directly goes to that mailbox and isn't shown on the booking.
5. Set `DEMO_SEQUENCE_SENDING=on` and choose **Live to the test inbox**. Book with the test inbox. Check both sender
   names, the plain-text version, the join, reschedule and cancel links, and a phone.
6. Reply to Malik's note. When the reply shows on the booking, press **I saw a reply arrive here**. Until then
   Malik's notes don't go to prospects.
7. Choose **Live to everyone who books**. Only bookings made after that are followed. Cal.com still owns every
   appointment email, so this adds Malik's notes only.

### Moving an appointment email from Cal.com to Selestial

One at a time. The screen refuses the move until you confirm Cal.com's copy is off.

1. Book a test call and list every email and text that arrives. Write down who sent each.
2. In Cal.com, check the event's Workflows, the account's and the team's Workflows, and the event's email settings.
3. Turn off Cal.com's copy of that one message. **Keep the calendar invite.** If Cal.com can't turn off the email
   without also dropping the invite, leave that message with Cal.com.
4. Book again and check the invite still arrives and the email doesn't.
5. Tick "I checked that Cal.com no longer sends the one I'm moving" and choose Selestial for it.
6. Book, move and cancel once more: exactly one of each message, and one calendar entry.

### Research

1. Start with *Read, and used only once approved*. Leave searches off.
2. For the first ten bookings, check every card against the site. Approve or discard before the note's time.
3. Move to approved sentences only if every match was right. Turn on searches last.

### Texts

The number, and the words to file for it: [call-texts.md](call-texts.md).

1. Get a number used for nothing else, on its own messaging profile whose webhook is this deployment's
   `/webhooks/telnyx`.
2. Register a campaign for sales call appointment texts, with the opt-in wording in `SMS_WORDING` and, if links
   will be sent, embedded links declared. Wait for approval.
3. Set the two `DEMO_SMS_*` settings, press **Check Telnyx**, and confirm the use case.
4. With the audience on the test inbox, set `DEMO_SEQUENCE_TEST_HANDSET` and turn on the join text only. Test the text, a
   normal reply, HELP, STOP and START.
5. Open it to everyone. Watch deliveries for a week before adding confirmation or change texts.

### Turning it off

- **Everything, at once:** choose **Off**, or unset `DEMO_SEQUENCE_SENDING`. The Growth emergency stop holds these too.
- **One message:** give it back to Cal.com on the screen and turn Cal.com's copy back on. Do both, or nobody sends it.
- **Texts or research:** their own switches. Join reminders go back to email.
- The code can be reverted on its own: the new tables stand alone, and the fields added to existing tables are
  optional. No migration was needed.

Messages missed while it was off are never sent later.

## What is proven, and what isn't

**By tests, with made-up people and stand-ins for Resend, Telnyx, Cal.com and websites:** `convex/demoSequence.test.ts`,
`demoTexts.test.ts`, `demoFollowUp.test.ts` and `convex/lib/demo/**`. With a moved clock, a hiring booking gets exactly
its confirmation, prep note, day-before and join messages; a repeated webhook adds nothing; an old reminder never goes
after a move; a cancellation ends it.

**Read live, changing nothing:** the event's public page, Resend's verified domains and webhook, Telnyx's numbers and
campaign.

**Not verified. Each needs a person before launch:**

1. A real signed Cal.com delivery with these questions, and what a reschedule and a location update contain.
2. Which emails Cal.com sends, whether each can be turned off while the invite stays, and any account Workflow.
3. Malik's address, his name as shown in inboxes, and a reply that arrives.
4. Inbox placement, and how the emails look in Gmail, Outlook and Apple Mail. The previews are from a browser.
5. The recruiting video: no link was given.
6. Any text at all.
7. Ads: the Cal.com event has its own Meta Pixel app that also reports "Schedule". With Selestial's tracking, one
   booking could be counted twice. Not changed here.
8. The event is 30 minutes long on Cal.com.
