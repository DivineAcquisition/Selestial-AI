# Verification and go-live steps

Phase 6 of the email build. This page says what was checked, and how. Passing tests is not the same as
production-ready: the go-live steps below still have to happen.

## Checked in automated tests (convex-test, edge runtime)

| Area | Where | What it proves |
|---|---|---|
| Tenant isolation | `notifications`, `inboxes`, `emailVerification` | A notice never reaches another company's member, even when named. Another company can't read, change or disconnect an inbox, and can't read notices. |
| Permissions | `notifications`, `inboxes` | Only the Owner connects, changes or disconnects inboxes. Each person changes only their own settings. Security notices are always on; account notices are always on for the Owner. |
| Opt-outs | `notifications`, `emailVerification` | Category off → no notice. Unsubscribe turns off one category for one person, only on a POST or a button press. Security and account notices refuse it and carry no unsubscribe link or header. |
| Rendering | `templates`, gallery screenshots | Every template stays inside a 600px table layout. No scripts. Only http(s) links, and each link also appears in the plain text. At most one button. Missing values are left out. Values from records are escaped. Each email is under 40 KB (Gmail clips at 102 KB). |
| Threading | `inboxes` | A reply joins the applicant's own thread, with threadId, In-Reply-To, References and a `Re:` subject. A job board's thread is never joined. Header values can't add lines. |
| Duplicates | `notifications`, `emailVerification` | One notice per event, record and person. A webhook report delivered twice is recorded once. Approval reminders and the digest go once per hour window. |
| Retries | `emailVerification`, `inboxes` | A refused notice is retried and goes exactly once. A Gmail 5xx is never resent; the message is marked unconfirmed. A Gmail 429 is retried. |
| Disconnected inboxes | `inboxes` | A message for a broken inbox waits and goes nowhere else. It goes once the inbox is reconnected. A refusal mid-send waits too. Disconnect revokes the grant, or keeps it when it's shared. |
| Expired and tampered links | `notifications` | A forged or altered unsubscribe token answers nothing. An approval decided or expired before its notice went sends nothing, with the reason recorded. |
| Webhook authenticity | `emailVerification`, `recruiterProviders` | On the real HTTP route, a forged signature gets 401 and changes nothing. Complaints stay distinct from bounces, are accepted after delivery, and block the address. |
| Sender rules | `notifications` | Every From is built from configured, verified addresses. An unverified From, or a header that adds a line, is refused before Resend is called. A company name is only a display name. |
| Recruiter preserved | `recruiterGmail`, `recruiterInvite`, … | All existing Recruiter mailbox tests pass unchanged. |

Other checks:
- Full suite: 1160 passed.
- `tsc` passes for the app and for Convex.
- eslint shows no errors.
- `next build` succeeds.

## Checked by eye

- **All 12 emails** were rendered with Playwright in light and dark, at 720 and 390 px. Dark-mode
  contrast was fixed for secondary text and tones.
- **Settings › Notifications:** settings, recent notices, the blocked-address banner, and the email
  preview gallery (desktop, phone, dark, plain text). Checked for console errors and horizontal
  overflow at 390 px.
- **Connected apps › Gmail:** the inbox list, a broken inbox, the findings from the first read, the
  connect form, and the Outlook "Coming soon" card.

## Not verified here

- **No live send through Resend.** Rendered templates were not sent to `delivered@resend.dev`,
  `bounced@resend.dev` or `complained@resend.dev`. The Resend tool needs the From address chosen by a
  person.
- **No real Google sign-in.** The OAuth round trip, Gmail sending, threading and revocation ran against
  a faithful fake of Google's endpoints. No Google account can sign in from this environment.
- **Outlook / Microsoft 365** is not built.

## Go-live steps

1. **DNS at GoDaddy.** Replace the two `_dmarc` TXT records with one:
   `v=DMARC1; p=none; rua=mailto:<a mailbox you read>; adkim=r; aspf=r`. With two records, DMARC
   isn't applied at all. Every Resend sending subdomain is already verified.
2. **Convex settings on the live backend (terrific-avocet-835).** Done on 2026-11-18: `APP_ORIGIN`,
   `LINK_ORIGIN`, `NOTIFY_EMAIL_FROM` and `SALES_REPLY_DOMAIN` are set. `COMPANY_EMAIL_FROM` and
   `PLATFORM_REPLY_TO` are left unset: company mail keeps `RECRUITER_EMAIL_FROM`, and since December 26 notices take
   replies at `support@selestial.io`. Set the same values on stoic-gazelle-731 if it is ever used. The full list:
   - `APP_ORIGIN=https://app.selestial.io`. Without it, notices go without buttons or images, and
     member invitations aren't emailed.
   - `LINK_ORIGIN=https://link.selestial.io`.
   - `NOTIFY_EMAIL_FROM=Selestial <notify@updates.selestial.io>` (since December 26; never an address on the root domain).
   - `COMPANY_EMAIL_FROM=<chosen address>@mail.selestial.io`. Optional: otherwise
     `RECRUITER_EMAIL_FROM` is used.
   - `PLATFORM_REPLY_TO=<a monitored Selestial inbox>`. Optional: otherwise `support@selestial.io`.
   - `SALES_REPLY_DOMAIN=reply.selestial.io`.
3. **Resend webhook for the live backend.** Done on 2026-11-18. Its secret is stored as
   `RESEND_WEBHOOK_SECRET` on terrific-avocet-835. A forged request gets 401 and a signed one gets
   200. The setup was:
   `https://terrific-avocet-835.convex.site/webhooks/resend` with these events: delivered, bounced,
   complained, failed, suppressed, delivery_delayed, received. Put its signing secret in
   `RESEND_WEBHOOK_SECRET` on that deployment. Today the only endpoint points at stoic-gazelle-731.
4. **Google Cloud (Gmail).**
   - The OAuth consent screen lists `gmail.readonly`, `gmail.send`, `openid` and `email`.
   - Authorized redirect URI: `https://terrific-avocet-835.convex.site/oauth/google/callback`.
   - Until verification, add test users.
   - Submit for verification. `gmail.readonly` is restricted and needs a CASA assessment.
   - Pub/Sub topic `GOOGLE_PUBSUB_TOPIC`: give `gmail-api-push@system.gserviceaccount.com` the
     Publisher role. Push subscription to `https://terrific-avocet-835.convex.site/webhooks/google/pubsub`,
     authenticated as `GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT`.
5. **Deploy.** Merge PR #111. Since #114, the live backend changes only through a merge to main.
6. **After deploy,** send one controlled test of each email to `delivered@resend.dev`, then one to
   `bounced@resend.dev` and one to `complained@resend.dev`. Confirm each message's status on its row.

## Why Selestial's email reached spam: checked December 26, 2026

The Owner's onboarding email ("... is set up on Selestial", December 26) went to spam. Resend's record of it shows why. It came
from **`notify@selestial.io`, the root domain, not `notify@notify.selestial.io`** as go-live step 2 says. The root also sent the 14-day
email sequence (`malik@selestial.io`): 1,662 emails in 30 days, 660 of them on December 8 after almost none before, with 2.5% bounced.
And until December 26 the root had no working DMARC. Mail providers judge both kinds of email together.

**Fixed December 26, on the Owner's go-ahead:** `NOTIFY_EMAIL_FROM` on the live backend (stoic-gazelle-731) is now
`Selestial <notify@updates.selestial.io>`. That name is verified and isn't shared with campaigns or HighLevel. It was
`Selestial <notify@selestial.io>`. Campaigns should leave the root as well:
`grow.selestial.io` is verified in Resend for them (December 26). Since that day all 14 emails of the
14-day sequence send from `malik@grow.selestial.io`, with replies to `malik@selestial.io`. Resend only allows edits while it is paused.
Its 14 templates live in Resend, not here. On December 27 their footers were changed from "Selestial LLC · 7404 Executive Pl" to the
name and address in `convex/lib/email/platformIdentity.ts`, and their hidden preview text no longer matches the page colour. When
either of those two facts changes in the code, change the templates too, then publish them.

| Found | What it affects | Fix |
|---|---|---|
| **Two `_dmarc.selestial.io` TXT records** (`v=DMARC1; p=none;` twice). With two, mail providers act as if there is none | Everything without a DMARC record of its own: sign-in codes (Clerk, `@selestial.io`), `auth.`, `updates.`, `mail.`, `reply.`, and people's own `@selestial.io` mail | Done by the Owner on December 26: one record is left |
| **Two keys at `resend._domainkey.mail.selestial.io`.** A provider may check a signature against the wrong one and call it forged | Every company's business email from `mail.selestial.io` | Done by the Owner on December 26: only Resend's current key is left |
| **HighLevel sent from the same names.** `notify.` and `mail.` carried Mailgun's MX and LeadConnector's SPF, so campaigns sent there shared their reputation with sign-up and account email | Welcome email and every notice (`notify.`), company email (`mail.`) | Done: a lookup on December 27 found none of those records left, and the Owner confirmed HighLevel no longer sends email. Resend's own records on both names are in place |
| **Notices had no Reply-To**, and mail to `notify@` went to HighLevel's servers | Every notice | Fixed in code: replies go to `support@selestial.io` |
| **Hidden preview text in the page's own colour**, a known spam signal | Every email built with the kit | Fixed in code. SpamAssassin's score for the welcome email's words and layout went from 0.7 to 0.0 (5.0 is spam) |

In order: SPF and the return address for all five sending names, their other DKIM keys, and Clerk's records. The words of the email are
not the problem.
Google Workspace has no DKIM key at its usual place (`google._domainkey.selestial.io`), so people's own mail may be unsigned: turn it on
in Google Admin, Gmail, Authenticate email. Raise DMARC to `p=quarantine` only after the first three are fixed and have settled for two weeks.
