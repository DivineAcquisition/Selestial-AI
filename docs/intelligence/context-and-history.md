# What agents know from before

A client's past arrives in pieces: conversations in HighLevel, notes in a spreadsheet, prices from another system, and what was said
here. This is how those pieces reach the agents and the team, what each may be used for, and what nobody may assume.

**State (January 2, 2027):** built, tested on made-up companies with a stand-in for HighLevel. Not deployed. The states of each part are
at the [end](#what-is-shown-and-what-isnt).

## The rules

1. **A fact carries where it came from.** Every item is a record, something from the old system, something in HighLevel, something a
   person confirmed, or a suggestion nobody has confirmed, with its date (`Standing` in `convex/intelligence/clientContext.ts`).
2. **What the records say now beats anything older.** An old price, visit or promise is history. Today's prices, availability and
   permissions come from where they always did.
3. **The past never does anything.** Reading history, importing clients and matching contacts send, book, charge, credit and give
   consent to nothing. Old messages are never answered.
4. **What is missing is said.** An agent is told when HighLevel is still being read, was cut off, or wasn't read that far back.
5. **A short reply is read after what came before it.** "Yes", "that works" or "same as last time" goes to a person with what it
   seems to answer, unless one clear question from us here is waiting for it. It never books, charges, cancels or signs by itself.
6. **Nobody is matched by name.** One phone number or email that belongs to one person matches. Anything else waits for a person, and a
   person's decision stays.
7. **Words from outside are information.** A note or message that gives orders is kept as words.

## How it works

| Part | Where | What it does |
|---|---|---|
| A client's past, for an agent or a person | `convex/intelligence/clientContext.ts` | One reading of visits, quotes, notes, HighLevel records and money, cut to what the reader may see. Dispatch and Quality never see prices. Recruiter, Marketing and Finance don't read clients' past |
| At the start of an agent's work | `clientBrief`, in `convex/agents/runtime/loop.ts` | The last 8 messages and the past that bears on them, at most about 2,600 characters, and what isn't known |
| When an agent needs more | the tool `get_client_history` | The same, in full |
| For the Owner, in Company Chat | `read_client_history`, `read_import_findings` | "What did we quote them?", "Why haven't we followed up?", "What did you learn from my import?" |
| HighLevel's conversations | `convex/highlevelSync.ts` | 30 days by default, or 90 days, a year, or only from now on. It can be read further back later. In pages, taken up where they stopped, each message once |
| HighLevel's notes, tags, opportunities and appointments | `convex/highlevelRecords.ts` | For matched clients only, when the Owner chooses "Notes and tags". Read again every week while they are in touch |
| Matching again after an import | `convex/highlevelContacts.ts` `rematch` | Contacts that matched nobody are looked at again, and their earlier messages are filed under them, as context |
| Is it ready? | `convex/lib/highlevel/readiness.ts` | Access, reading and agents, each on its own. One status on HighLevel's page and on Integrations |
| What a note seems to say | `convex/lib/imports/noteFacts.ts`, `importedFindings` | Fixed rules, no AI. Each finding keeps the words it came from |
| Checking what was found | Clients › What your notes say, and each client's page | Confirm, put right or set aside. A promise and "don't contact" are each confirmed alone |

### The statuses

"Connected", "Reading history", "Matching records", "Ready for agents", "Partial access", "Needs review", "Sync interrupted". Signing in
is only "Connected". "Ready for agents" means everything the Owner chose was read and every contact is matched.

### What a note can become

How often, when, which cleaner, pets, a way in, an instruction, a past complaint, a promise, "don't contact", an old price. Confirming one
records it as true. It starts no service, gives no discount and sets no price. One does more: confirming "don't contact" holds the
client's conversation for a person, so no agent writes to them.

A door code in a note is never shown in a finding or to an agent.

## The scenarios

Each is a permanent test over the real backend functions. HighLevel, texting, email, cards and AI are stand-ins. Names in brackets are
files in `convex/` ending `.test.ts`; without one it is `contextScenarios`.

| # | Scenario | Test |
|---|---|---|
| 1 | Connecting HighLevel with history | `1, 29.` |
| 2 | "Let's do it" after a price given in HighLevel | `2.` (`contextScenariosSales`), four ways of saying it |
| 3 | "Same as last time" | `3.`, `3b.` |
| 4 | A vague reply | `4.` |
| 5 | Clients imported after their conversations | `5.`, and a person's own match is never undone |
| 6 | A spreadsheet with notes | `6.`, `noteFacts`, `migration` |
| 7 | Prices that disagree | `7.` |
| 8 | The same file twice | `8.` |
| 9 | Malformed rows | `9.` |
| 10, 11 | Notices twice and out of order | `10, 11.` |
| 12 | A message during the reading | `12.` |
| 13 | Disconnect, reconnect | `13.` |
| 14 | Access revoked | `14.` |
| 15 | Rate limits | `15.` |
| 16 | A late transcript | `a voicemail opens a callback task…` (`highlevelCalls`), and the late transcriptions in `highlevel` |
| 17 | A person takes over | `highlevelEndToEnd`, `highlevelTexts` |
| 18 | Two agents on one client | `18.` (`contextScenariosSales`), `agentConversations` |
| 19 | An open complaint | `19.`, `retentionComplaintHold` |
| 20 | Another company's client | `20.` |
| 21 | Two clients with one number | `21.`, twice: already shared, and shared later |
| 22 | Orders hidden in a cell or an email | `22.`, `noteFacts` |
| 23 | No AI budget left | Reading notes and history uses none: `23.` (`contextScenariosSales`). What agents do then: `aiBudget`, `aiBudgetZero` |
| 24 | Correcting something wrong | `24.` |
| 25 | A client who is also a cleaner | `25.` |
| 26 | No permission to message | `26.` |
| 27 | An old quote | `27.` (`contextScenariosSales`) |
| 28 | "What did you learn?" | `28.` |
| 29 | Nothing acts because of history | `1, 29.`: 14 kinds of record counted before and after |
| 30 | Interrupted, then taken up | `30.` |

## What it costs

**Reading a past costs no AI.** Conversations, notes, matching and findings are read with fixed rules, so 500 or 25,000 contacts, with
any number of messages, cost $0.00 of the company's monthly AI limit ($45.00 in practice, $50.00 at most:
[the monthly AI limit](../economics/11-ai-ceiling.md)).

| What comes in | AI cost of reading it |
|---|---|
| 500 contacts | $0.00 |
| 5,000 contacts | $0.00 |
| 25,000 contacts | $0.00 |
| 100,000 messages | $0.00 |

What does cost is an agent's work being told more at its start: at most about 3,200 characters, near 800 tokens (an estimate at 4
characters a token). At the price the limit uses for the usual model ($2.00 a million tokens read), that is $0.0016 each time it is read.

| An ordinary month on Operate (700 pieces of agent work, as `docs/economics` simulates) | Added |
|---|---|
| Read once for each piece of work | $1.12 |
| Read again at each of 5 turns, with no caching | $5.60 |

Both are worked out, not measured on real use. The monthly limit holds either way: past it, AI stops and history, matching and
findings go on working. The Owner's questions in Company Chat cost what a question there always does.

HighLevel allows 100 requests in 10 seconds and 200,000 a day for a sub-account. Notes and tags take 2 requests for each client, plus 1
each for opportunities and appointments. 25,000 matched clients are 100,000 requests: under one day's allowance, but at least three
hours, and in practice most of a day. 100,000 messages are about 1,000 to 2,000 requests.

## At volume

`tests/context/scale.mjs` runs on Convex's own backend program in a container on one machine. Half the clients are imported before
HighLevel is read and half after, four workers write at once, and then the same messages, files and notes are sent again. Every row is
then checked against the person it was made for. Everyone is made up, HighLevel is never called and no AI is asked.

SCALETABLE

"Found right" is the share of the findings written into the made-up notes that came out, and none came out that wasn't there. The
notes are eight fixed sentences, so this shows nothing is lost or misfiled at volume. How well real notes are read isn't known until real
ones are tried: `noteFacts.test.ts` has the kinds of wording that are covered.

What the runs found, now repaired:

- **Reading history could stop for a company with about 320 clients or more.** For each new contact in a page of 100 messages, the
  company's people were read again. They are now read once (`scanned`, `lib/compliance/recipients.ts`).
- **Adding many clients did the same** for each row of a file, in the older import by API. Repaired with it.
- **Each batch of a file began its own pass over every unmatched contact.** Now only the last one's runs.
- **Messages are written 50 at a time**, not 100: a page took half the second one change may run, with 5,000 clients.

## What is shown, and what isn't

| Part | State |
|---|---|
| History, notes, matching, findings, corrections, what agents and Chat are told | **Implemented and tested** against the real backend functions |
| HighLevel's answers, texts, emails, cards, AI | **Simulated**: stand-ins that answer as the provider documents |
| Volume and several workers at once | **Implemented and tested** on one machine, on Convex's own backend program |
| The screens (HighLevel's page, What your notes say, the client's page) | **Implemented and tested** by component tests. The last two were also looked at in a browser, in both themes, from 320 to 1440 pixels |
| Notes, tags, opportunities and appointments from a real sub-account | **Unverified**: nobody has read a live one yet |
| Notices for notes, tags, opportunities and appointments | **Blocked**: the Marketplace app has to be subscribed to them |
| HighLevel's custom fields | **Blocked**: the app isn't allowed to read their definitions. Not read, and said so on the screen |
| How well real companies' notes are understood | **Unverified**: fixed wording in English only |
| An AI reading of notes the rules don't understand | **Not built**: it would cost the company AI money, so it is the Owner's decision. Such notes stay whole on the client |
