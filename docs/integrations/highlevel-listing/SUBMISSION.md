# Selestial for HighLevel: marketplace submission, field by field

Checked against HighLevel's developer docs on December 3, 2026:
- Create Marketplace App.
- App Review Guidelines v3.
- App Testing Guide.
- Help-center articles on listing type, distribution type, pricing and getting started.

The portal doesn't publish limits for the tagline, the description length, the logo or screenshots. Where these docs say "keep it short", that's our choice, not HighLevel's rule. Anything marked **you** needs a decision or an account only you have.

## Before you submit: blockers

1. **Marketplace-started installs: built.**
   - An install from HighLevel's own Marketplace page is held for an hour. The installer lands in Selestial, signs in if needed, and the Owner confirms it for their company. Guideline 3 says installation must complete without errors.
   - Installing again on a sub-account that is already connected just renews its access.
   - Still open: an agency-wide bulk install that names no single sub-account is answered with "choose one sub-account". Each location is connected from its own company.
2. **Messages through HighLevel: built.** Agents reply to texts and emails. Missed calls and voicemails become callback tasks for a person, and the allowed agent texts once through HighLevel that the team will call back; answered calls are context and Quality evidence. No agent answers or places a call.
   - Guideline 5.1: the app may be rejected if it differs materially from the description or the demo.
3. **Redirect URL domain: fixed (December 10, 2026).** Guideline 3 says redirect URLs must match a verified domain, and
   HighLevel refuses any redirect URL containing "highlevel". The old address (`.../oauth/highlevel/callback` on
   `*.convex.site`) broke both rules, so installs never came back to Selestial.
   - The address is now `https://app.selestial.io/oauth/crm/callback`, on our own domain, passed straight through to
     Convex by `next.config.ts`. Events go to `https://app.selestial.io/webhooks/crm` the same way.
   - The old Convex routes still answer, so nothing aimed at them breaks.
4. **Using HighLevel's logo.**
   - Guideline 1.1: HighLevel's logos and brand assets "must not be used unless authorization has been provided".
   - Guideline 2.2: third-party logos must not be used in screenshots "in a way that implies ownership, partnership, or endorsement".
   - You asked for the real logo, so `with-highlevel-logo/` uses it: HighLevel's own mark from gohighlevel.com, not redrawn.
   - `without-highlevel-logo/` is the same five images with a neutral chat icon in that tile. Every other mention of HighLevel is a plain text reference, which the guidelines allow.
   - Every image carries "Selestial is not affiliated with or endorsed by HighLevel" (guideline 2.3).
   - **Recommendation:** submit `without-highlevel-logo/` unless HighLevel has authorized the logo in writing. Keep the logo set for if they do.

## 1. Create App dialog

| Field | Enter | Why |
|---|---|---|
| App Name | **Selestial for HighLevel** | The "<Your Brand> for <Service>" form from guideline 2.1. |
| App Type | **Public** | Listed and installable once approved. |
| Target User | **Sub-account** | One business location per Selestial company. HighLevel says this **can't be changed later**. |
| Who Can Install | **Both Agency and Sub-account** | HighLevel's recommended option. An agency installing still lands on one location, which the business's Owner then confirms in Selestial. |
| Listing Type | **Standard** | White-label listings may not mention HighLevel at all, and ours has to. |
| Bulk install | **Yes** | Mandatory for new apps and can't be reverted. Each location still needs its own Owner to confirm, so a bulk install never turns anything on by itself. |

## 2. Build › Profile

**App Logo:** Selestial's mark only: `public/icons/icon-512.png`, the violet tile. Guideline 2.2 forbids third-party logos in the app logo.

**Company Name:** Selestial

**Category:** **you** pick from the portal's list. Closest fits, in order: AI / Automation, Communication, CRM / Productivity.

**Tagline** (no limit published; kept short):
> An AI operations team for cleaning businesses that works from your HighLevel conversations.

**App Description.** Guideline 2.4 rules:
- Cover what it does, who it's for, the value, the costs, and what setup is needed.
- No "sub-account" or "agency" wording.
- No unsupported performance claims.

> **Selestial for HighLevel** connects your HighLevel account to Selestial, an AI operations team for residential and commercial cleaning businesses.
>
> **What it does**
> - Reads new texts, emails and calls in your HighLevel conversations, and matches each contact to a client, applicant or cleaner in Selestial by phone number or email.
> - Hands each conversation to the agent whose work it is: Sales for new inquiries, Care for current clients, Dispatch for cleaners, Retention for cancel risk, Quality for complaints, Recruiter for applicants.
> - Lets the agents you allow reply through your own HighLevel number and email, so every message stays in the same HighLevel conversation and email thread.
> - When someone on your team replies or calls from HighLevel, the agents step back from that conversation until you hand it back. Your workflow and campaign messages are kept as context and don't stop the agents.
> - Uses HighLevel's own call transcriptions as evidence for quality cases. Call recordings are never downloaded.
>
> **You stay in control**
> - Nothing is read and no agent acts until the Owner reviews the setup and turns it on.
> - You choose which agents can use HighLevel and whether to read the last 30 days as background. Past conversations never create tasks or send messages.
> - A contact that matches no one, or more than one record, waits for a person. No agent acts on it until you decide.
> - Selestial can't see or pause your HighLevel workflows and doesn't try to.
> - Uninstalling stops all reading and sending, and Selestial deletes its access.
>
> **Who it's for:** cleaning businesses that use HighLevel as their inbox and want AI agents working from those conversations.
>
> **Requirements and costs:** a paid Selestial subscription (selestial.io). This app is free to install. Texts sent through HighLevel use your HighLevel phone system and are billed by HighLevel as usual. Selestial doesn't charge for them again.
>
> Selestial is not affiliated with or endorsed by HighLevel.

**Preview Images / Screenshots** (1920×1080 PNG, in this order):
1. Connect HighLevel. Put your AI team to work.
2. Step 1: see exactly what Selestial can use.
3. Step 2: choose which agents can use it.
4. Step 3: agents answer, you can step in any time.
5. Step 4: every contact is matched on evidence.

**Search Keywords** (limit: 200 characters; this is 196):
> cleaning business, maid service, janitorial, AI agents, AI receptionist, lead follow-up, customer care, dispatch, cleaner scheduling, quality, reviews, retention, recruiting, SMS, call transcripts

**Website:** https://selestial.io · **Privacy Policy:** https://selestial.io/privacy · **Terms:** https://selestial.io/terms
- These aren't mandatory in the current flow (guideline 6.4). Fill them in anyway.
- **You:** confirm the privacy page names HighLevel data: what is read, why, how long it's kept, deletion on uninstall.

## 3. Build › Pricing

**Free.** Selestial bills its own subscription separately, and the description says so (guideline 9 forbids hidden costs).

Don't set up HighLevel billing meters: Selestial records each send once on its own side and charges nothing for HighLevel sends.

## 4. Build › Advanced Settings

**Redirect URL:** `https://app.selestial.io/oauth/crm/callback` (see blocker 3). It must match `HIGHLEVEL_REDIRECT_URI`
exactly: the code exchange and every token refresh send it.

**Scopes.** Least privilege; each scope must be justified at review (guideline 6.1). These match `HL_SCOPES` in `convex/lib/highlevel/client.ts`.

| Scope | Used for |
|---|---|
| `conversations.readonly` | Read the location's conversations. |
| `conversations/message.readonly` | Read texts, emails, calls and HighLevel's own call transcriptions. |
| `conversations/message.write` | Agents the Owner allows reply through the location's own number and email, in the same conversation and thread. |
| `contacts.readonly` | Match a HighLevel contact to a Selestial client, applicant or cleaner by phone or email. |
| `contacts.write` | Only if the Owner turns them on: a note for each visit or deal change, and a tag naming which kind of Selestial record a matched contact is. Never creates contacts. |
| `locations.readonly` | Confirm the installed location and show its name and number to the Owner. |
| `opportunities.readonly` / `opportunities.write` | Only if the Owner turns on opportunities: list pipelines for the Owner to choose, and keep Sales' deals in step there. |
| `calendars.readonly`, `calendars/events.readonly` / `calendars/events.write` | Only if the Owner turns on appointments: list calendars, find what was already written, and show upcoming visits there with automations off. Selestial stays the schedule of record; nothing is deleted. |
| `oauth.readonly` / `oauth.write` | Only for an install made at agency level or on several sub-accounts: list the sub-accounts the app is installed on so the Owner can choose theirs by name, and get a token for that one sub-account from the agency's token (`POST /oauth/locationToken`). Nothing else is read with the agency's token. |

Every scope is now used: notes, tags, opportunities and appointments are built (`convex/highlevelMirror.ts`). Reviewers check that every scope is used, so show each one in the scope video (APP-REVIEW.md).

**Webhook URL:** `https://app.selestial.io/webhooks/crm`

Events: **InboundMessage, OutboundMessage, LocationUpdate, AppInstall, AppUninstall** (`UNINSTALL`).
- Signatures are verified with HighLevel's Ed25519 key.
- Repeat deliveries are dropped by `webhookId`.

**External Authentication:** off.

## 5. Manage › Secrets

Create a Client Key and copy the **Client ID** and **Client Secret** straight into Convex. The secret is shown once.

```bash
npx convex env set HIGHLEVEL_CLIENT_ID <client id>
```

```bash
npx convex env set HIGHLEVEL_CLIENT_SECRET <client secret>
```

```bash
npx convex env set HIGHLEVEL_INSTALL_URL "<the app's install link from the portal>"
```

```bash
npx convex env set HIGHLEVEL_REDIRECT_URI "https://app.selestial.io/oauth/crm/callback"
```

An install made by an agency is exchanged as a Company token when HighLevel refuses it as a sub-account's
(`exchangeCode`), and the Owner then picks their sub-account in Selestial.

## 6. Support (guideline 7)

- Support email: **support@selestial.io**.
- First response within **24 hours**. **You:** confirm someone covers that inbox to that standard.
- Support comes from us directly, never sent on to a third party.

## 7. Submit for review: the Loom demo (guideline 4.1)

Record it on a HighLevel test account (Sandbox) with test contacts only. No real customers, and no real messages sent to real people.

1. **Install:** from the HighLevel marketplace, then the Owner confirms in Selestial. Also show starting the install from Selestial.
2. **Setup:**
   - Show the checked capabilities.
   - Choose the agents and the history setting.
   - Turn it on.
3. **Main function:**
   - A test contact texts the location's number.
   - The text appears matched in Selestial, and the right agent answers through HighLevel.
   - The reply appears in the HighLevel conversation.
4. **Data sync:**
   - Source is HighLevel and the destination is Selestial.
   - Deduplication is by HighLevel message id, so webhook, sync and history never double up.
   - A 10-minute sync catches anything a webhook missed.
5. **Edge cases:**
   - A teammate replies or calls from HighLevel, and the agents step back.
   - A workflow message doesn't stop them.
   - An unmatched contact waits in "Contacts to review".
6. **Uninstall:** remove the app in HighLevel. Selestial shows "Reconnect needed", stops reading and sending, and its access is deleted. Show **Disconnect** in Selestial too (guideline 8).

## What I couldn't confirm from HighLevel's pages

- Character limits for the tagline and description.
- Logo and screenshot size, format and count.
- Video specs.
- Which submit-step fields are required.

Use the sizes above unless the portal's upload boxes say otherwise.
