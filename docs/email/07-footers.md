# Email footers: who sent it, why, and what the person can do

Every automated email ends with a truthful sender, the reason it came, where to get help, the policies that apply,
and the controls that person really has. The footer comes from the record, never from the words of the email: an agent
or an Owner can't write, change or remove it. A footer is one part of handling email properly. It is not a legal
certification, and this page doesn't claim one.

## 1. One source per sender

| Sender | Source | Footer |
|---|---|---|
| Selestial | `lib/email/platformIdentity.ts` | Reason, `support@selestial.io`, Privacy Notice, Terms, "Selestial, operated by Divine Agency LLC · Software for cleaning companies" |
| A company | Its own public profile (`bookingSettings.profile`), read by `companyBrand` in `lib/messaging/companyMail.ts` | Reason, its public email, its privacy page, its name and mailing address. Missing details are left out; nothing is borrowed from Selestial or another company |

A customer's automatic email also carries a small "Powered by Selestial", once, below the letter and never as the button.
Mail to applicants and cleaners says "sent via Selestial" as before. From the company's own Gmail or HighLevel the same line
ends the plain words. A person's reply has neither (`docs/notifications/00-architecture.md` §2).

`lib/email/kit.ts` builds the HTML and the text footer from the same lines. `lib/email/layout.ts` is the older frame and
takes the same closing. The purpose of a message is its recorded category (`sendIntents.category`), never its content.

## 2. Rules

- **Essential mail** (security, billing, account, service notices) never offers to unsubscribe. Marketing opt-outs never stop it.
- **Notices a member can turn off** link to `/app/settings/notifications` and keep their one-click unsubscribe.
- **A company's marketing email** needs recorded permission, no suppression, the company's mailing address and a signed
  unsubscribe link. `checkSend` runs when it is queued and again at every claim, retries included. Anything missing means
  it isn't sent, and the reason names the fix.
- **Selestial's Growth email** needs a signed unsubscribe link, on every send. Turning on a new live journey, or adding
  email to a live one, also needs the public trust record to give the same mailing address (`lib/growth/address.ts`).
  Journeys that were already live keep running.
- **Opt-out links** are signed, carried in the URL fragment, need no sign-in and ask first. Only a POST acts, so link scanners
  and previews change nothing. Doing it twice changes nothing more. A company's opt-out covers that company only.

## 3. Coverage

| Path | Sender | Trigger → renderer | Purpose | Controls | Notes |
|---|---|---|---|---|---|
| Welcome, account setup | Selestial | `notify/route` → `notify/compose` → kit | Requested setup | Settings link | |
| Recruiter ready, new roles | Selestial | `recruiterOnboarding` → same | Setup result | Settings, one-click | The reason differs when a teammate started setup |
| Agent approvals, escalations, summaries, "acted" | Selestial | `notify/*` → kit | Configurable | Settings, one-click | |
| Security, inbox disconnected, payment failed, price change | Selestial | `notify/*` → kit | Essential | None by design | |
| Support answers | Selestial | `supportMail` → layout | Requested | None | Alerts to staff are an exception, below |
| Messaging and Partner notices | Selestial | `messagingNotices`, `partnerNotices` → layout | Essential or optional | Partner settings link on optional ones | |
| Invitation to a team | Selestial | `invitations` → kit | Requested by a member | Ignore it | |
| Waitlist confirmation | Selestial | `waitlist` → kit | Requested | None | |
| Founding Partner invitation | Selestial | `foundingPartners` → kit | Promotional invitation, staff-sent | Postal address, unsubscribe, one-click, suppression | New controls in this change |
| Founding Partner access ending | Selestial | `foundingPartners` → kit | Service | None | |
| Growth journeys and staff messages | Selestial | `growthInbox` → `growthEmail` | Promotional | Postal address, reply or link, one-click, suppression | The reason follows the recorded source; a business Selestial found is never told it signed up |
| Sales-call appointment | Selestial | `demoSequence` → kit | Service | None | Off by default. Until it is on, Cal.com sends these (section 4) |
| Malik's sales-call notes | Selestial | `demoSequence` → `demo/sequence/copy` | Follow-up to a booked call | Postal address, reply "unsubscribe", mailto List-Unsubscribe, suppression before each send | Off by default. No link or one-click button |
| Prospector | The company | `prospectorSend` → `prospector/write` → its own Gmail | Outreach | Its own footer, address, unsubscribe | Unchanged |
| Applications, interviews, offers, portal | The company | `recruiter/outbox` → outbox → `companyMail` | Recruiting | Recruiting permission rules | |
| Cleaner offers, reminders, statements | The company | `dispatch/*`, `finance/cleanerOutbox` → outbox | Service | None | |
| Quotes, proposals, agreements, invoices | The company | `sales`, `finance`, `agreements` → outbox | Service | None | |
| Visits moved, cancelled, reminded, late, finished; plans changed | The company | `lib/notices` → outbox | Service | None | `docs/notifications/01-matrix.md` |
| Sales follow-ups | The company | `sales/outbox` → outbox | Recorded as service | None | Left as recorded; see section 7 |
| Booking confirmation and request | The company | `booking/messages` → outbox | Service | None | |
| Booking reminder, return offer | The company | `booking/messages`, `retention/outbox` → outbox | Marketing | Address, unsubscribe, one-click | |
| Agent and chat tools | The company | Same outboxes | As above | As above | Tools can't set sender, category or footer |
| Marketing agent | None | Publishes posts and ads | | | It has no email sending path |
| A person's reply from the Inbox | The company | `conversation_reply` → outbox | Person to person | None | Signature and thread kept |

Company email that leaves through the company's **own Gmail or HighLevel** has no Selestial frame: it is that business's own
mailbox. Marketing email there still gets the full text footer and, through Gmail, the one-click headers. Selestial
doesn't pass those headers through HighLevel, so there the visible link is the control.

**Exceptions, on purpose.** Internal alerts to Selestial staff carry no public footer: `signupAlerts`, `teamSetup`,
`requests`, `lib/operations/alerts`, the host alert in `demoSequence`, and the staff alert in `supportMail`.

`lib/email/bypass.test.ts` fails when a new file hands email to a provider or writes its own email page without being
added to its list with a reason.

## 4. Email other services send

None of these change with a deploy. Each needs a person signed in to that service.

| Service | Email | What is left to do |
|---|---|---|
| Clerk | Sign-in code, password reset and change, address change, new device, locked account | The six templates now carry the closing. Compare with `node scripts/auth-emails.mjs --check`, install with `--apply --app-origin https://app.selestial.io`, adding `--live` for production |
| Stripe (Selestial's account) | Subscription receipts and invoices | Settings › Business › Public details: check the support email, privacy and terms links. The address there must match the confirmed one |
| Stripe (each company's account) | Receipts to customers | The company's own Stripe public details |
| Cal.com (sales calls) | Confirmation, reminder, change | Check the sender name, support address and policy links in its email templates |
| Google | Permission and security notices | Google's own; the consent screen should name Selestial with the same policy links |

## 5. The legal name

Divine Agency LLC operates Selestial, and since 2026-12-24 everything says so again, at the owner's request. From 2026-12-22 to
then it said Selestial LLC. Email footers say "Selestial, operated by Divine Agency LLC". The switch is
`FUTURE_LEGAL_NAME` in `lib/email/platformIdentity.ts`: with either flag false, footers say "Selestial". Nothing reads revenue. The Terms,
Privacy Notice, EULA and Messaging Practices have `*-2026-12-24` versions naming it; earlier versions keep the name they had.

The mailing address is 7404 Executive Place, Suite 400 #1014, Lanham, MD 20706 everywhere since 2026-12-22: the site footer, the
Terms, Privacy Notice and EULA (`*-2026-12-22b`), and Growth email. New Growth email can't be turned on if the trust record and
`SELESTIAL_POSTAL_ADDRESS` ever differ.

The live trust record is data, so a deploy doesn't change it. `npx convex run trust:completeAddress` puts the suite in a record
still without it; `npx convex run trust:nameOperator` replaces
Selestial LLC with Divine Agency LLC in it. Any later change is made in Staff › Trust.

## 6. What an Owner sees

Settings › Messaging › Email has a preview with **Service email** and **Marketing email**, built by the real renderer with made-up
people. Under it is what is missing and a link to add it: Booking rules, where only the Owner can save. An address
already given for another purpose is suggested, never published for them. Setup finishes without any of this.

## 7. Rollout and rollback

Before deploying:

- **Companies with no mailing address can't send return offers.** Booking reminders already needed one.
- **Growth and Founding Partner email stop if `ACTION_LINK_SECRET` isn't set** on the deployment.
- **Sales follow-ups are recorded as service email.** One sent long after an enquiry with an offer in it may count as marketing.
  They were not reclassified: that is the owner's decision.

To roll back, deploy the previous version. There is no schema change or migration. Opt-outs are ordinary
`contactPermissions` and `growthSuppressions` rows that the older code also reads, so none is lost. Two things stop working
after a rollback: the one-click address `/booking/unsubscribe`, and the unsubscribe links in Founding Partner invitations.
The visible link `/b/unsubscribe` keeps working. Keep `ACTION_LINK_SECRET` the same, or links already sent stop working.

## 8. Checks

`emailFooters.test.ts` runs the welcome, Recruiter, marketing and opt-out paths through the real queue to a fake provider.
`lib/email/templates/templates.test.ts` checks every template. Pictures are in `docs/email/previews/`: Chromium at 390 and 720
pixels, made-up details. They are browser pictures, not tests in Gmail, Outlook or Apple Mail.
