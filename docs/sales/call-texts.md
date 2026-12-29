# Texts about a booked sales call: the number and its registration

What has to exist before `DEMO_SMS_FROM` can be set. The messages, switches and safeguards are in
[demo-follow-up.md](demo-follow-up.md). On December 24, 2026 the owner chose the toll-free route: the profile
and the number (steps 1 and 2) exist, and `DEMO_SMS_FROM` and `DEMO_SMS_PROFILE_ID` are set in production. The verification
(step 3) was filed the same day. No text can go until it is approved.

## Why a number of its own

Selestial's registered number carries sign-in codes and account notices only, and STOP blocks a whole messaging profile:
someone stopping call reminders must never stop their own sign-in codes. The app refuses that number, the Growth number and
any company's number for these texts.

## Recommended: a verified toll-free number

| | Toll-free | Local (10DLC) |
| --- | --- | --- |
| Filed as | The business itself, with its registration number | A campaign under a registered brand |
| Fits today | Yes: Divine Agency LLC, doing business as Selestial, as on the toll-free registration approved on December 15 | Yes: the same company's brand is registered |
| Fees | The number and each text | Also a $15 review and a monthly campaign fee, billed three months at first |
| Time, by Telnyx's own guide | 1 to 2 weeks | Days, plus 1 to 7 for vetting |

The app accepts either (`convex/lib/demo/sequence/telnyxNumber.ts`).

## In Telnyx

1. Create a messaging profile, **Selestial · call reminders**: United States only, a small daily spend limit, webhook
   `https://api.selestial.io/webhooks/telnyx` (API v2), the address **Check Telnyx** compares with in production. Put nothing else on this profile.
   Its automatic reply to HELP is the one in the table: the opt-in wording promises an answer.
2. Buy one toll-free number with SMS and put it on that profile.
3. File its verification with the text below. The registration number (EIN) and contact are the ones on the approved
   registration; they are read from Telnyx when filing and never kept here.

| Field | Text |
| --- | --- |
| Legal name, trade name, website | Divine Agency LLC, doing business as Selestial, `https://www.selestial.io` |
| Use case | Appointment reminders |
| Volume | 100 a month |
| Summary | Divine Agency LLC operates Selestial, software for cleaning companies. Someone who books a sales call on our website can choose to get texts about that one appointment: a reminder 15 minutes before with the meeting link, and a notice if the time changes or the call is canceled. No promotional messages. |
| How people opt in (500 characters at most) | After booking at `https://www.selestial.io/book-a-call`, the confirmation page shows an unticked box: "I agree to receive texts from Selestial about this appointment, including reminders and schedule changes. Message frequency varies. Message and data rates may apply. Reply STOP to opt out or HELP for help. Consent is optional." They tick it, type their number and press "Text me about this call". Booking alone never opts anyone in. See `https://www.selestial.io/sms-opt-in/calls` |
| Opt-in evidence | `https://www.selestial.io/sms-opt-in/calls` (live before filing) |
| Privacy, terms | `https://www.selestial.io/privacy`, `https://www.selestial.io/terms` |
| Sample 1 | Selestial: Your call with Malik starts at 2:00 PM EST. Join here: https://meet.google.com/abc-defg-hij Reply STOP to opt out. |
| Sample 2 | Selestial: Your call with Malik has moved to Wednesday, January 13 at 3:00 PM EST. Check your updated invite. Reply STOP to opt out. |
| Sample 3 | Selestial: Your call with Malik on Wednesday, January 13 has been canceled. No more reminders for this booking. |
| HELP reply | Selestial: texts about the sales call you booked. For help, email support@selestial.io. Message and data rates may apply. Reply STOP to opt out. |
| Links | Yes: the Google Meet address of the person's own call |

## When it is verified

1. In Convex production, set `DEMO_SMS_FROM` (+E.164) and `DEMO_SMS_PROFILE_ID`, and `DEMO_SEQUENCE_TEST_HANDSET`.
2. HQ › Sales › Booked calls › Switches and checks: press **Check Telnyx**, then confirm the use case.
3. With the audience still on the test inbox, turn on the 15-minute text. Try the text, a normal reply, HELP, STOP and START.
4. Only then open it to everyone.
