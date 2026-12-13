# Selestial business email (managed email)

Cleaning companies can send and receive business email through their agents without connecting Gmail. Every
agent that emails people outside the company uses it: Recruiter, Sales, Dispatch, Care, Retention and Marketing,
plus a person replying from the Inbox. Gmail remains an optional connection to an existing inbox.

This page covers the audit, the architecture, what was decided, and what still has to be configured outside
the code. Earlier pages in this folder cover platform notices (`02`), connected inboxes (`03`), wiring (`04`) and
verification (`05`).

## 1. Audit: what existed before this work

| Area | State before | Now |
|---|---|---|
| Resend sending (`lib/messaging/email.ts`, `lib/email/senders.ts`) | Working. A From address had to be configured and verified; a company name was only a display name. Company email went from one shared sender ("via Selestial"). | Reused unchanged. Business email now goes from each company's own address on a verified Selestial domain. |
| Resend webhook (`http.ts /webhooks/resend`) | Working and verified (Svix signature) for delivery events. `email.received` was used only for Sales reply keys. | It now also files every received email into a durable table (`emailInbound`). |
| Sales reply routing (`salesInbound.ts`, `lib/sales/replyAddress.ts`) | Working: opaque `e-<hex>@SALES_REPLY_DOMAIN` reply keys. | Reused. A Sales email keeps its own reply key. Every other conversation gets a key of the same shape. |
| Outbox (`messages`, `messaging.deliver`, `checkSend`, `sendIntents`) | Working: permission, consent, suppression, quiet hours, retries, idempotent provider keys. | Reused. It is the only outbox. The managed identity is decided inside `deliver` at send time. |
| Billing ledger (`lib/messagingBilling`) | Working: `email_out` at $0.002 per recipient from messaging funds, captured once. | Reused unchanged. The Owner's test is included free; receiving is free. |
| Gmail (`mailboxConnections`, `lib/recruiter/outbox.ts`) | Working for reading and sending, by purpose. | Kept. Gmail still sends for the purposes it is connected for. It never takes over a conversation that started on a Selestial address. |
| Custom sender domains | None (only staff-configured env senders). | Built: Owner requests, staff approve, Resend creates the domain, its real records are shown, Resend verifies. |
| Inbox UI | Texts only. | An Email tab: conversations, who answers, take over, pause, return, reply, and attachments. |
| Super-admin | Messaging money and SMS ops, but no email. | `/staff/email`: senders, health, restrictions, limits, domains, stuck inbound. |
| Telnyx email | None. | None. The provider sits behind `EmailProvider` (`lib/email/provider.ts`). |
| Prospector | Sends only from a mailbox the Owner connects (`lib/prospector/mailbox.ts`), never Resend. | Unchanged. Resend's acceptable-use policy forbids cold and scraped-list email. |

## 2. Three kinds of email, kept apart

1. **Selestial platform email.** Security, billing and onboarding notices go from `notify.`, `auth.` and
   `updates.selestial.io`. These purposes (`member_notice`, `verification_code`, `operator_alert`, …) never go
   through the managed identity (`NOT_BUSINESS` in `lib/email/managed.ts`), and messaging funds never block them.
2. **Customer business email.** Applicants, customers and cleaners hear from the company's own identity on
   `mail.selestial.io`, or on the company's verified domain.
3. **Prospector outreach.** This goes only from a mailbox the Owner connects for Outreach. It never touches Resend.

## 3. The managed identity

- **Address:** `<name>-<team>-<4 random chars>@mail.selestial.io`, for example
  `novara-hiring-k7m2@mail.selestial.io`.
  - The name part is taken once, when the address is made. Renaming the company never changes it.
  - The random part prevents squatting and guessing.
  - Reserved words (admin, support, selestial, …) are refused.
- **Two teams:** `hiring` (Recruiter) and `team` (Sales, Care, Dispatch, Retention, Marketing, invoices). Which
  one applies comes from the record a message is about (`teamOf`). Applicants and customers never share an
  address.
- **Ownership:** the `emailSenders` registry row ties the address to the company. Rows are never deleted or
  reassigned, even after the company is deleted (`companyDeletion.ts` keeps them), so nobody can later receive
  another company's replies.
- **Display name:** "Company · Team", built from the company name and the Owner's label (at most 40 characters,
  no header characters). Signature: plain text, at most 400 characters.
- **One shared domain with aliases, not a subdomain per company.** Resend's sending identity is the domain, so
  aliases on one verified domain need no DNS work per company and no per-domain quota. Per-company isolation comes
  from per-company limits, health and suspension (section 7).

## 4. Sending (`messaging.deliver` → `resolveManagedFrom`)

At send time, for a business email of a company that has business email turned on:

1. **Restricted** (staff suspended it, or it was paused automatically for health): the email waits with the
   reason. It is never sent from another identity.
2. **The conversation** (`emailThreads`) is found or made. It keeps its team, its From address and its reply key
   for its whole life.
3. **Taken over or paused:** an agent's email waits with code `taken_over`. A person's reply goes.
4. **Daily limit** (500 by default; the Owner can only lower it, staff can raise it): the email waits until the
   next day.
5. **Sender:** the team's chosen sender.
   - A custom-domain sender is used only while its domain is verified.
   - If it isn't verified, the email waits, unless the Owner allowed the Selestial address as a fallback *and*
     this conversation hasn't been written from the custom address yet.
   - A conversation that started on one address stays there (a Gmail or custom domain connected later doesn't
     move it).
6. **Reply-To:**
   - Sales: its own reply key.
   - Otherwise, with Selestial replies: the conversation's opaque `e-<32 hex>@reply.selestial.io`.
   - With business replies: the Owner's own address.
7. **Headers:** `In-Reply-To` and `References` from the conversation, so mail clients thread it.
8. Every other check is the outbox's own (consent, suppression, quiet hours, plan, funds), unchanged.

## 5. Receiving (`emailInbound.ts`)

- **Webhook:** `/webhooks/resend` verifies the Svix signature. For `email.received` it calls
  `emailInbound.record`, which stores the facts and deduplicates by Resend's email id (a delivery repeated by the
  webhook is kept once).
- **Durable processing:**
  - `fetchAndFile` fetches the full email from `GET /emails/receiving/{id}`.
  - A 429 or 5xx is retried after 1, 5, 15, 30 and 60 minutes. A 404 is final ("Resend no longer has it").
  - The hourly `sweep` restarts stuck rows.
  - The original row is never lost: a failed step leaves it `failed`, and staff can try it again.
- **Routing (server-side only):**
  - Recipients (To, CC, Delivered-To) are matched to a conversation's opaque reply key, or to a company's own
    address.
  - Anything else is handed to the existing Sales and Growth routers without keeping any content.
  - A guessed key matches nothing.
- **Untrusted content:**
  - HTML is sanitized (`lib/email/sanitize.ts`) and shown in a sandboxed iframe.
  - The quoted history is cut from the reply text.
  - Inbound email never changes permissions, billing or agent instructions.
- **Sender checks:**
  - The sender must be the conversation's counterpart and pass SPF/DKIM/DMARC as Resend reports them.
  - Otherwise the conversation goes to review and no agent acts.
- **Automatic replies:**
  - Detected (`Auto-Submitted`, `Precedence`, `X-Autoreply`, list headers, bounce senders), kept, and never
    answered.
  - More than 20 emails an hour on one conversation sends it to review.
- **Attachments:**
  - Only an allowlist of types (PDF, images, Office, text), at most 10 files and 10 MB each, stored in Convex
    storage.
  - Opened only by members who can see the conversation, and every opening is recorded.
  - Checked like any upload before it opens (`docs/operations/09-file-intake.md`, "Email attachments"):
    held while its check runs, never opened if its bytes aren't its type.
  - A download that fails for a temporary reason (busy or unreachable service, a 408, 429 or 5xx answer) is
    tried again after 1, 5 and 30 minutes (`ATTACHMENT_RETRY_MS`), then marked failed with how often it was
    tried. A download only reads, so asking again is safe. An answer that says the service no longer has it
    (404) is not asked again.
- **Who acts:**
  - A hiring conversation goes to Recruiter (`applicantReplied`), linked to the application through
    `sourceMessages`.
  - A customer conversation goes to Care (`clientCare/intake.receive`).
  - Sales replies use Sales' own router.
  - Anything else goes to the Owner's review.
  - Hiring decisions (offers and declines) stay with the Owner.
- **Retention:**
  - Message content and attachments are kept 365 days and then removed. The facts (when, for whom, outcome)
    remain.
  - Unmatched rows keep facts only for 90 days.
  - Company deletion removes everything except the never-reassigned address registry.

## 6. Owner experience

- **Recruiter overview:** a "Your hiring email is ready" card, shown only when business email really works for
  hiring (`managedEmail.card`).
  - Actions: preview, send a test to myself, customize, connect Gmail instead.
  - It disappears once Gmail sends hiring mail, once the test reply comes back, or when hidden.
  - Onboarding sends nothing.
- **Settings › Email & texting › Business email:**
  - The three options (Selestial email, your domain, Gmail), each with its real state.
  - The sending identity.
  - Branding and signature, with a sample preview (desktop or phone, applicant or customer, labelled
    "Sample").
  - Where replies go.
  - Sending preferences: the sender per team, the fallback, the daily limit, links to quiet hours and agent
    permissions.
  - Usage and delivery health.
  - The guided domain flow with the provider's real records and Copy buttons.
- **Inbox › Email:**
  - Each conversation shows who answers it (agents, a person, needs you), an unread marker, the linked record and
    attachments.
  - Take over, pause agents, return to agents, and reply from the same address.
  - The "An email needs a person" notice links to `/app/inbox?tab=email&thread=<id>`.

## 7. Billing, health and oversight

- **Billing:** `email_out` is $0.002 per recipient from messaging funds, charged once per message through the
  existing ledger (idempotent by message).
  - Free: receiving email, the Owner's test (`email_test`), and Gmail sends.
  - With no balance, the email waits with the outbox's existing explanation and funding link.
- **Health** (per company, rolling window from delivery webhooks):
  - The company's email pauses by itself when its bounce rate is over 5%, or it has at least 2 complaints and a
    complaint rate over 0.3%.
  - Only that company is paused. Waiting email goes once staff resume it.
- **Staff (`/staff/email`):**
  - Companies with their addresses, sent today against the limit, bounces, complaints, and restrictions.
  - Suspend, resume, and set the limit (each needs a reason and is recorded with the staff member).
  - Domain requests to approve or decline.
  - Received email that failed or matched nothing, as facts only, with "Try again".
  - No message content is shown.

## 8. Custom domains (`emailDomains.ts`)

1. The Owner enters the domain (a sending subdomain such as `mail.yourcompany.com` is recommended, so their
   existing mailbox and website records are untouched) and an address. They confirm they have authority over the
   domain.
2. Free webmail, Selestial domains, reserved addresses and domains another company holds are refused. A company
   can have at most 2 requests open.
3. Staff approve. Selestial then calls `POST /domains` (sending only). The records Resend returns are shown
   exactly as given, never invented.
4. "Check now" (at most 10 an hour) calls `POST /domains/{id}/verify` and reads `GET /domains/{id}`. The hourly
   sweep also checks.
5. Once verified, the custom sender exists. The Owner explicitly chooses it per team; new conversations use it
   and existing ones keep their address.
6. If the domain later fails, email from it waits with the reason (or uses the explicitly allowed fallback, only
   for conversations not yet written from the custom address).

## 9. Verified against the real provider (2026-12-08, read-only)

Checked with the Resend API:

- `mail.selestial.io`: verified, sending enabled.
- `reply.selestial.io`: verified, sending and **receiving enabled**.
- `notify.`, `auth.`, `updates.selestial.io` and `selestial.io`: verified, sending only.
- Webhooks to both Convex deployments (`terrific-avocet-835`, `stoic-gazelle-731`): enabled, including
  `email.received`, `email.delivered`, `email.bounced`, `email.complained` and `email.suppressed`.

No email was sent during this work. The provider-backed end-to-end check is in section 10.

## 10. Go-live checklist

1. On each Convex deployment, set:
   - `MANAGED_EMAIL_DOMAIN=mail.selestial.io`
   - `SALES_REPLY_DOMAIN=reply.selestial.io`
   - (already set) `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`.

   Without `SALES_REPLY_DOMAIN`, replies have no route: business email shows "Not ready yet" with that reason, and
   the card stays hidden.
2. Send the Owner test from a staff-owned test company to a staff mailbox. Reply to it. Check that the settings
   panel shows "Your reply came back".
3. Send one Recruiter invitation to `delivered@resend.dev`, and one to `bounced@resend.dev`. Check:
   - one `email_out` charge for the first;
   - the bounce lowers health;
   - no charge for the bounced one beyond the approved policy.
4. Custom domains: the Resend plan's domain limit decides how many companies can verify their own domain. Raise
   the plan before approving requests beyond it.
5. Telnyx email, when wanted: implement `EmailProvider` for it. No agent workflow changes.

## 11. Not built in this phase (known gaps)

- A per-agent sending-hours schedule beyond the company's quiet hours (those apply to email today).
- Logo upload specific to email (the letter uses the company's existing brand logo and colour).
- New templates for every business moment listed in the brief. Today's emails use the existing agent-written
  bodies inside the company letter frame (`companyLetter`).
- Activity cards on each record's own timeline for received email. Events (`email.reply_received`, …) are
  recorded and the Inbox shows them, but the record pages read `messages`, not `emailInbound`.
