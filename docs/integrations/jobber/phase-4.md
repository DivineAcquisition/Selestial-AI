# Jobber integration — Phase 4: approved actions

December 4, 2026. Builds on [phase-3.md](phase-3.md) and the Owner's decisions in [decisions.md](decisions.md).

Agents can now act on Jobber's records, but only in ways the Owner allows, and only through Selestial's
existing approvals and Agent permissions. There are two kinds of action:

- **Changes written to Jobber** (assign or move a visit). These are built, but **not offered yet**: no Jobber
  mutation has been verified.
- **A follow-up on an open Jobber quote**, sent through Selestial's own texting or email and never through
  Jobber. This one works today, once the Owner turns it on.

## What was built

| Piece | Where | What it does |
|---|---|---|
| Three actions in Agent permissions | `convex/lib/permissionCatalog.ts`, `convex/lib/controls/capabilities.ts` | **Assign team members to a visit in Jobber** and **Move a visit to a new time in Jobber** (Dispatch). Both can go no higher than "Do it and tell me". **Follow up on an open Jobber quote** (Sales). All three start **off** in every company, per the Owner's decision. A Jobber change shows as unavailable, with the reason, until it is verified, so nothing can switch it on. |
| The verified-change check | `convex/lib/jobber/writes.ts` | A change is offered only when three things hold. (1) It is marked verified in code, which happens only after its mutation was checked in the schema and tried on a Jobber testing account. (2) This account's schema lists the mutation; `jobberSchema:inspect` now stores the account's mutation names on the connection. (3) Jobber hasn't refused it for this connection. Today nothing is verified, and the mutation names are candidates only. |
| Jobber actions | `jobberActions` table, `convex/jobberActions.ts` | One keyed row per prepared action, so preparing it twice makes one. The row's id is the persisted action id. Each row records what will change, on which platform, and whether a client is contacted. It also keeps a snapshot of the record as it was when prepared. |
| Approvals | proposal kind `jobber_action`, `afterJobberDecision` in `convex/approvals.ts` | Under "Ask me first", an action waits in the one approvals queue (48 hours; it is never treated as approved). Approving runs every check again, against the record as it is now. "Do it and tell me" starts at once. |
| Writing to Jobber | `jobberActions.write`, `mutate` in `lib/jobber/api.ts` | Each change is sent once. "No answer" (a timeout, a server error, an unreadable reply) is kept apart from "Jobber said no". With no answer, the action is **Being checked**: Selestial reads the visit back and records success only if the change is there. It tries once more only if the read shows the change didn't happen. A permission refusal is recorded on the connection, and that change isn't offered again. **Done** appears only after Jobber confirms. |
| Loop prevention | `jobberRecords.selestialWrite` | After a confirmed change, the visit Jobber returned is stored, along with the version Selestial wrote. When Jobber's webhook for that change arrives, nothing reacts to it as if a person had edited the visit. |
| Owner edits while pending | `afterRecordChanged` (called when a record is stored or removed) | If the record changes in Jobber, anything prepared on the old version that hasn't gone yet is set aside, and its approval leaves the queue. A change written by the worker is also checked against the record as it is at that moment. |
| Quote follow-up | `prepareFromFindings`, `sendFollowUp`, `jobberClaim` in `convex/messaging.ts` | See below. |
| Erasing a client | `stopJobberFollowUps` in `convex/lib/trust/erase.ts` (the Jobber step of `dataRights.eraseCustomer`) | Every quote follow-up prepared for the client loses its drafted words. One that hasn't gone is cancelled and its approval closed, so it can't be approved or sent; a message it already handed over and still waiting is stopped. One that went stays on the card as sent, without its words. The deletion record's Jobber step counts both. |
| Disconnect | `stopActions` (from `stopWorkIn`) | Nothing waiting goes ahead: approvals close, and queued messages are marked not sent. A change still being checked is reported as "not known whether Jobber made this change; look at the visit in Jobber", never repeated. |
| Screens | `src/components/app/jobber/actions.tsx`, `findings.tsx`, `setup-flow.tsx` | A new **Actions** tab lists what agents may do with Jobber and why each item is or isn't available, with a link to Agent permissions. It also has one card per action: what will change, where, whether a client is contacted, and its status (Waiting for approval, In progress, Done, Didn't happen, Stopped, Being checked), with Approve and Skip for Owners and Managers. Finding cards offer **Prepare a follow-up** when it's allowed, and otherwise say why not. Setup step 4 now says what agents may do. |

## The quote follow-up

1. **Who starts it.** The Sales agent prepares one for a quote only when all of these hold:
   - Sales is using Jobber.
   - The permission is above Off.
   - The quote was **made after the first import finished**, so a record brought over at connection never starts outreach.
   - It is awaiting a response (or "sent") for 3+ days, with no job made from it.

   An Owner or Manager can also ask for one from a finding; Agent permissions still decide whether it waits for approval.
2. **Checks when it is prepared:**
   - The client is linked.
   - The shared sending policy would allow it: recorded consent (a Jobber email or phone is **not** consent), quiet hours, the do-not-contact list, and a sender set up.
   - The client hasn't written since the quote was made.
   - Nobody contacted them in the last 3 days.
   - No other follow-up for them is waiting.
   - One follow-up per quote, ever.
3. **What it says.** One short message from the company's sender name. It goes by email when the client has an address, otherwise by text.
4. **After approval.** The quote is **read from Jobber again**, then the message is handed to Selestial's sending (`sales_follow_up`, with consent and quiet hours checked again). If Jobber can't be read, nothing is sent and the card says so.
5. **When it is sent.** If any of these happened in the meantime, the message is stopped:
   - The quote was accepted, converted, declined or archived.
   - A job was made from it.
   - Jobber was disconnected.
   - The client wrote.
   - Someone on the team messaged them.
6. **Status.** The card's status is the provider's delivery status: Sent or Delivered, Not sent with the reason, or "Not known whether it went. It was not sent again."

Jobber's own reminders and automations can't be inspected through its API. The follow-up therefore never
claims Jobber hasn't already written to the client: each card keeps the finding's "Jobber doesn't share its
messages" line, and the Owner decides whether to turn this on.

## Tests

All **mocked**: there is a stand-in Jobber, now shared in `tests/jobberFake.ts`, and a mock email provider.
Nothing reaches Jobber or any client. For the change tests only, the changes are marked verified with
`setVerifiedWritesForTests`, so the outbox is exercised.

`convex/jobberActions.test.ts` has 8 tests:
- No Jobber change is offered until verified, and nothing can raise one. Every action starts off. The 20-day-old quote from the import starts nothing, even with follow-ups set to "Just do it". No message is queued and no mutation is sent.
- A follow-up on a new quote:
  - Nothing is prepared until the client's consent is recorded. Then the agent prepares one and it waits for approval.
  - The approval names the client and quote and says nothing changes in Jobber. Preparing again makes no second one.
  - Once approved, the quote is read from Jobber again and the email goes through Selestial.
  - The card says Done, and no mutation is sent to Jobber.
- Stopping a follow-up:
  - A quote accepted in Jobber while it waits for approval: set aside, approval closed.
  - A quote converted after approval but before sending: the fresh read stops it.
  - The client writing after approval: stopped. Nothing is sent.
- Changes to Jobber (verified for the test):
  - **Write succeeds but the answer is lost:** the visit is read back, the action is Done, exactly **one** mutation is sent, and Jobber's webhook for Selestial's own change starts nothing.
  - **Refused:** reported as didn't happen, nothing shown as done, and the change is no longer offered.
  - **Owner edits the visit while it waits for approval:** set aside, and approving afterwards is refused.
  - **Disconnect stops pending work.** A change that stops being verified after approval isn't written.
- Cross-company: another company can't prepare an action on these records.

`src/components/app/jobber/jobber.test.tsx` has 2 new render tests:
- A finding says when follow-ups are off, and offers to prepare one when they're on.
- Action cards show what changes, where, whether a client is contacted, Waiting for approval with Approve, Being checked for an unanswered change, and no Approve for an Office member.

The earlier Phase 2 and 3 tests still pass with the shared stand-in Jobber.

## Still depends on external setup

1. **Verify the visit mutations.**
   - Connect a Jobber testing account and run `npx convex run --prod jobberSchema:inspect '{"companyId":"<id>"}'`.
   - The output lists the real mutation names and inputs. Running it also stores them on the connection.
   - Compare them with the candidates in `lib/jobber/writes.ts` (`visitEditAssignedUsers`, `visitEditSchedule`) and correct the documents.
   - Try each one on the testing account, then set `verified: true`.
   - Until then, both changes stay "Not available yet".
2. **Write scopes in the Developer Center.** Add only the scope each verified mutation needs (for visits, most likely Jobber's jobs write scope), then reconnect the testing account. Without it, Jobber refuses the change, which is recorded and shown.
3. **Messaging for follow-ups:**
   - A sender address (Settings › Messaging) for email, or approved texting.
   - Recorded consent for each client. Jobber contact details don't count.
4. Everything still open from Phases 2 and 3: the webhook URL and topics, and the quote status words (`awaiting_response`, `sent`) checked against a testing account.

## Known limitations

- Dispatch doesn't yet choose a cleaner for an unassigned Jobber visit by itself. Once assigning is verified, a person picks a linked team member on the finding. Automatic choice would reuse Dispatch's eligibility check.
- Reply history covers what reaches Selestial: texts and emails recorded as client replies, and messages sent from Selestial. Replies that only reach Jobber or someone's own phone aren't seen.
- Jobber takes no idempotency key, so the protection against duplicates is reading the visit back. A change made by someone else between the lost answer and the read-back would be taken as Selestial's.

## Next: Phase 5

Release verification on a Jobber testing account: verify and enable the visit mutations, then run each failure case live. Live checks stay separate from the mocked tests above.
