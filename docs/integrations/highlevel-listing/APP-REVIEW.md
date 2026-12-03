# App review details: what to enter

These are answers for HighLevel's "App review details" step. Both videos are required. Record them on a HighLevel test sub-account with test contacts only: no real customers, and no messages to real people.

Before you fill the form in:
- **Scopes.** Every scope is now used. Notes, tags, opportunities and appointments are built; turn them on in setup before recording.
- **Selestial URL.** Every `app.selestial.io` below is a guess. Use whatever address you actually sign in at.

---

## 1. "Share a video demonstrating the app end-to-end" (Loom URL)

Aim for about 6–8 minutes, in one continuous take where you can. Say each step out loud as you do it.

1. **Intro (15s).** "Selestial is an AI operations team for cleaning businesses. This app connects one HighLevel sub-account to one Selestial company, so Selestial's agents work from the HighLevel conversations. HighLevel stays the inbox."
2. **Install from the HighLevel Marketplace (1 min).**
   - Open the app's listing in HighLevel and click Install.
   - Choose the test sub-account and allow access.
   - You land in Selestial. Sign in if asked.
   - The page shows "Confirm the HighLevel install" with the sub-account's name. As the Owner, click **Connect … to …**.
3. **Install from Selestial (30s).** Show Settings › Integrations › HighLevel › **Connect HighLevel**, which is the other way in. You can skip finishing it if it's already connected.
4. **Connection check (45s).**
   - The status changes from "Checking" to "Connected".
   - Point out the capability list: messages, calls, contacts, sending texts. Transcriptions show "Not checked yet" until a real answered call exists.
   - Say: "Nothing has been read for agents yet."
5. **Setup (1 min).**
   - Choose the agents allowed to use HighLevel.
   - Choose history: "The last 30 days, as context".
   - Point out "Selestial can't see or pause HighLevel workflows".
   - Click **Turn on HighLevel for these agents**.
6. **Main journey: an inbound text (2 min).**
   - From a test phone, text the sub-account's HighLevel number as a test client, e.g. "Can you move my cleaning to Friday?"
   - In Selestial, the text arrives matched to the test client and goes to the right agent.
   - The agent's reply is sent through HighLevel. Open the HighLevel conversation and show the reply there, in the same thread.
   - Then send an email to the sub-account from a test client's email address. The agent's answer appears in the same HighLevel email thread.
6b. **Writing into HighLevel (1.5 min).**
   - In setup, turn on notes and tags, pick the pipeline and its stages, and pick a calendar with its own client notifications off. Save.
   - Open a test deal in Selestial and move it to Quoting. In HighLevel, the opportunity moves and a note appears.
   - Book a test visit, then move it. The HighLevel calendar shows it, then moves it.
   - Cancel the visit. It's marked cancelled in HighLevel, not deleted.
   - Show the "selestial client" tag on the contact.
7. **Data sync (45s).** Say:
   - "HighLevel is the source; Selestial keeps a copy for the agents."
   - "Messages are deduplicated by HighLevel's message ID, so a webhook, the 10-minute catch-up sync and history never double up."
8. **Edge cases (1.5 min).**
   - Reply from inside HighLevel as a team member. In Selestial, the agents step back from that conversation.
   - Show a HighLevel workflow message in a conversation. It does not stop the agents.
   - Text from an unknown test number. It waits in "Contacts to review", and no agent acts until a person decides.
   - Text STOP from the test phone. The contact is opted out and no automatic reply goes from Selestial.
   - Call the sub-account's number from the test client's phone and don't answer. A "Missed call" task to call them back appears in Selestial, and the test phone gets one text through HighLevel saying the team will call back. No agent places a call.
9. **Uninstall (45s).**
   - Remove the app in HighLevel. Selestial shows "Reconnect needed", and reading and sending stop.
   - Also show **Disconnect** in Selestial.

## 2. "Share a video showing why you need the scopes" (Loom URL)

Aim for 3–4 minutes. For each scope, name it, say why it's needed, and show where its data appears in Selestial.

| Scope | Say | Show |
|---|---|---|
| `locations.readonly` | "Confirms which sub-account was installed and shows its name and phone number to the Owner." | Setup page: the sub-account name. |
| `conversations.readonly` | "Reads the sub-account's conversations so each one stays linked to the same HighLevel thread." | Inbox in Selestial: a conversation labelled HighLevel. |
| `conversations/message.readonly` | "Reads texts, emails and calls, including HighLevel's own call transcriptions, so agents have context. Call recordings are never downloaded." | A matched message in Selestial; the 30-day history setting. |
| `conversations/message.write` | "Lets the agents the Owner allows reply through the sub-account's own number and email, so replies stay in HighLevel, in the same thread." | An agent's text reply and email reply appearing in the HighLevel conversation. |
| `contacts.readonly` | "Matches a HighLevel contact to a Selestial client, applicant or cleaner by phone or email." | "Contacts to review" with an unmatched contact. |
| `contacts.write` | "When the Owner turns them on, adds a note for each visit or deal change, and a 'selestial client/applicant/cleaner' tag on matched contacts. It never creates contacts." | The note and the tag on the test contact in HighLevel. |
| `opportunities.readonly` | "Lists the pipelines and stages so the Owner can choose where Sales' deals go, and finds an earlier copy so nothing is doubled." | The pipeline and stage pickers in setup. |
| `opportunities.write` | "Keeps Sales' deals in step in that pipeline: stage changes, then won or lost." | Move a test deal to Quoting in Selestial; it moves in HighLevel. |
| `calendars.readonly` | "Lists the calendars so the Owner can choose one for visits." | The calendar picker. |
| `calendars/events.readonly` | "Finds an appointment Selestial already wrote, so a retry never doubles it." | Say it; there's nothing on screen to show. |
| `calendars/events.write` | "Shows upcoming visits on that calendar, moves them when the visit moves, and marks them cancelled. Never deletes; automations are off for these writes." | Book, move and cancel a test visit in Selestial; watch the HighLevel calendar. |

Close with: "Each agent only acts within the permissions the Owner sets in Selestial, and uninstalling ends all access."

## 3. "Share test credentials …"

Don't paste a real customer's account. Create a dedicated reviewer login: an Owner of a test company on an active Selestial plan, with sample clients whose phone numbers you control. Then enter:

```
Selestial (where the app connects):
  URL:      https://app.selestial.io        <- confirm
  Email:    <reviewer login email>
  Password: <reviewer password>
  Role:     Owner of the test company "Selestial Review Co." (sample data only)

HighLevel side: install on any sub-account in your own test agency.
The reviewer account has no HighLevel sub-account connected yet, so installation can be tested from the start.

Test client already in Selestial: "Review Test Client", phone <a number you control>.
Text the installed sub-account's number from that phone to see the matched, routed reply.
Texts from any other number wait in "Contacts to review".

Support during review: support@selestial.io
```

Change the password once review is done.

## 4. "Share any other details …" (paste as is, after fixing the URL)

```
Selestial is an AI operations platform for residential and commercial cleaning businesses. This app connects ONE HighLevel sub-account to ONE Selestial company, so Selestial's agents (Sales, Customer Care, Dispatch, Retention, Quality, Recruiter) can work from that sub-account's conversations. HighLevel stays the inbox; Selestial does not copy it into a separate inbox for the business.

Installation:
- From the Marketplace: after allowing access you land in Selestial (sign in with the test credentials). The Owner confirms the install for their company. The pending install is kept for one hour and can be used once.
- From Selestial: Settings > Integrations > HighLevel > Connect HighLevel.
- Redirect URL: <your redirect URL>/oauth/highlevel/callback

Safety by design:
- Nothing is read for agents and no agent acts until the Owner reviews the setup and turns it on.
- The Owner chooses which agents may use HighLevel and whether the last 30 days are read as context. Past messages never create tasks or send messages.
- Contacts that match no record, or several, wait for a person.
- When a HighLevel user replies or calls in a conversation, agents step back from it. Workflow, bulk-action and campaign messages do not stop them.
- A missed call becomes a callback task for a person; the allowed agent texts once that the team will call back. No agent places calls.
- Selestial cannot see or pause HighLevel workflows and does not claim to.
- STOP / opt-out keywords are honored; Selestial sends no automatic keyword reply through HighLevel.
- Sends are made once. If HighLevel's answer is lost, Selestial checks the conversation instead of resending.
- Agents' emails to someone who emailed through HighLevel go back through HighLevel, in that thread (replyMessageId). Email bodies are sent as escaped plain text.
- Call recordings are never downloaded; only HighLevel's own transcriptions are read.
- Writing is opt-in per kind: notes, tags, opportunities (an Owner-chosen pipeline and stages) and appointments (an Owner-chosen calendar, written with toNotify=false). Only for contacts matched to a Selestial record; Selestial never creates contacts and never deletes anything in HighLevel.

Webhooks: InboundMessage, OutboundMessage, LocationUpdate, AppUninstall at <your webhook URL>/webhooks/highlevel. Signatures are verified with HighLevel's Ed25519 key, and repeat deliveries are dropped by webhookId. A 10-minute sync catches anything a webhook missed.

Uninstall: reading and sending stop at once, the connection shows "Reconnect needed" in Selestial, and Selestial deletes its tokens. The Owner can also Disconnect in Selestial.

Pricing: the app is free to install. Selestial is a separate paid subscription. Texts sent through HighLevel use the location's HighLevel phone system and are billed by HighLevel; Selestial does not charge for them.

Support: support@selestial.io, first response within 24 hours.
Selestial is not affiliated with or endorsed by HighLevel.
```
