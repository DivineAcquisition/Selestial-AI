# Prospector: what was verified, and how

Verified against the real backend functions (`convex-test`) with controlled test data. No real business, person, provider or mailbox was used.

- Every business, person and website is a fixture on a `.example` domain (RFC 2606), which no real business can own (`tests/prospectorFixtures.ts`).
- Hunter's and Apollo's APIs, DNS and websites are replaced through `setProspectorTransportForTests`.
- Gmail is a fake (`tests/fakeGoogle.ts`). It records what would have been sent and answers as Gmail does, including "slow down" and server errors.
- Billing runs against the Autumn stand-in and the test rate card.
- Only the clock is faked. The scheduler runs as usual.

Run with:

```
npx vitest run convex/prospector.test.ts convex/lib/prospector src/components/app/prospector
```

## End-to-end scenarios (Phase 8)

| Scenario | What the test shows |
| --- | --- |
| A walkthrough request, through to a walkthrough Sales booked | "Can someone come by for a walkthrough?" goes to Sales at once. A walkthrough Sales asks for without a time does not count. Once Sales saves it with a time, it counts once, in the week it was booked, on the Overview and in the report. Moving it to another day keeps it at one. The account appears under "Sourced by Prospector" with Sales' stage, no money is claimed for it anywhere, and Prospector writes nothing more. |
| Strict separation from Selestial's own Growth | Selestial's own suppression of an address is not read: that "stop" was said to Selestial, not to this company. When the person asks this company to stop, the company's own suppression list holds it. Fourteen Growth, prospect and acquisition tables hold exactly the same rows, unchanged, before and after the whole flow. |
| The plan lapses, then Prospector is paused | An approved email waits, unchanged, while the plan has lapsed. The accounts stay readable, and Find more is refused with the reason. Back on the plan, the email goes once at the next check. The Owner then pauses Prospector as the follow-up falls due: nothing goes. Resumed, the follow-up goes in the same Gmail thread, once. |
| Gmail says "not now" | A 429 makes the email wait 15 minutes and try again, and it then goes once. A follow-up refused three times fails and ends the thread. Activity says "couldn't be sent", and nothing more is sent a week later. |
| Gmail fails mid-send | A server error means the email may have gone, so it is never retried. Fifteen minutes later the loop marks it unconfirmed. It counts as contact: the thread ends and the business cools down. Activity says it may not have gone, and nothing is sent in the days after. |
| While coming soon | With Prospector not released, an email approved earlier stays unsent, whatever the time. Find more is refused. Another company can't start it, and can ask for early access, which turns nothing on. |
| Another company, and office staff | Another company's workspace shows nothing of this one. Reading, pausing, handing off or excluding this company's account from there is refused, and so is using this company's id. Office staff can read an account but cannot pause it, hand it to Sales or start Find more. Nothing changed for the company. |

## Verification states (`convex/lib/prospector/contacts.test.ts`)

- **Written to:**
  - a `valid` address;
  - an `accept_all` address that was published, provided or found by a provider.
- **Not written to:**
  - an `accept_all` address only guessed from a pattern;
  - `invalid` and `unknown` addresses;
  - an address never verified.
- **Stale:** a check older than 90 days is `stale`. The address is not written to until it is checked again, and the next research run re-checks it.
- **Unknown:** asked once more a week later, then left alone.
- **Never re-checked into use:** an invalid address.
- **Whatever the verification:** someone who asked not to be contacted, or whose address bounced, is never written to.

## Earlier phases (`convex/prospector.test.ts`)

| Area | What the tests show |
| --- | --- |
| Onboarding | Prefilled from the company's records and marked as such. A draft authorizes nothing and starts no work. Office staff can't start it. Another company sees nothing. |
| Confirmation | Targets, outreach authority and the monthly limit are confirmed once. One bounded first batch is queued; asked twice, nothing new. |
| Uploaded lists, no paid source | The batch waits and says why. The upload is previewed, then imported once per file. Customers, duplicates and nameless rows are skipped with reasons. Out-of-area and unplaceable businesses are set aside. robots.txt is honoured. No credits are spent and no address is written to without verification. |
| Hunter | Find, research, verify, then ask before the first email. Only what found something is charged. |
| The monthly cap | Paid work stops before any paid call. |
| Widening the strategy | Previewed. Only the Owner applies it. |
| Apollo | Connects only once Apollo approved Selestial. Tokens are sealed, and a one-time state is used once, by the Owner. |
| Sending | Only what was approved, from the company's own Gmail, inside the recipient's weekday hours and today's limit. Reply-To, List-Unsubscribe and one-click headers on every email. Follow-ups in business days, in the same thread, stopping on a reply. Holds for a missing or expired mailbox, weekends and the outreach pause. The opt-out link end to end. The company's suppression list. `TEST_RECIPIENTS` on a non-production backend. |
| Replies and the handoff | A price request goes to Sales at once with the full context note, and the qualified reply is counted. Later replies go into the Sales conversation, kept once. An answer is approved and sent in the thread. Broader mode answers without approval, and a quiet thread goes to Sales. Mail programs are told from people and strangers from the buyer. No, not now and unsubscribe are honoured. The mailbox reader opens only its own threads and buyers. |
| The workspace | Each account's record, with its sources and the conversation. Writing to a referred person only when asked, and once. Pausing one account and resuming on time. A person's handoff. A business kept off the list. Both notices. The feed and the weekly report. The Owner's company-wide log describing every Prospector event without names. |
| Chat | Outside words read as data. Every change is previewed first. Widening is refused to a manager. |

## Also covered

- **The rules reader** (`convex/lib/prospector/replies.test.ts`): all twelve categories, mail programs and mail servers, quoted text and footers cut, the details Sales needs, referred addresses, bounce kinds and the reply address.
- **The screens** (`src/components/app/prospector/prospector.test.tsx`): the Overview, onboarding, Adjust strategy, Accounts, an account as a manager and as office staff, Conversations and Activity.

## Not verified here

- **No real provider or mailbox was called.** The adapters follow the providers' published APIs (`00-audit.md`), and each needs its own check against a sandbox account once access is granted (`04-launch.md`).
- **Deliverability** (inbox placement, domain reputation) can't be tested with a fake mailbox.
