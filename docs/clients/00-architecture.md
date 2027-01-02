# Clients

**Operations → Clients** (`/app/clients`) is where a cleaning company sees who it works for,
what it does for them, where, and what happens next. It replaced Customers & Properties on November 18,
2026; `/app/customers` and `/app/records` redirect here with their query kept.

It reads the records the rest of Selestial already keeps. It adds no second customer, conversation,
agreement or money database: every number and state on it comes from the record that owns it.

## Decisions on record (November 18, 2026)

| Question | Decision |
|---|---|
| Plans | A running recurring plan books its visits 28 days ahead, through the same visit creation as a manual booking, at the plan's agreed price. A standing arrangement (short-term rentals) holds terms only; turnovers are booked one by one. |
| Prospects | A prospect is a relationship status on the same client record, not a separate list. A customer added in Sales starts as a prospect; booking a visit (by a person, a plan, Sales or the online booking page) makes them a client; history stays. The deal itself lives in the Sales pipeline. |
| Sales and Clients plans (decided November 18, 2026) | Both stay: Sales recurring plans (made by Sales bookings and proposals) and Clients service plans. The client's profile shows both, each changed where it lives; setting up a Clients plan at a property with a running Sales plan warns that it books visits on top. |
| Messages | Threads plus sending: texts and emails both ways, notes, scheduled follow-ups, take over and hand back. |
| Access | Office adds and edits clients and properties. Access instructions and office notes are for Owners and Managers only, and never appear in search, previews, Chat or agent summaries. Archiving and merging need an Owner or Manager. |
| Billing | The Owner's, as Finance is (decision of November 15, 2026). Enforced by the server, not by hiding the tab. |
| Agents and Chat | Draft only. Chat never sends to a client and never changes a plan; a person does, on the screens. |

## Where things live

| Concern | Record (owner) | Read and changed through |
|---|---|---|
| Client identity, relationship, owner, communication preferences, private notes | `customers` | `convex/clients.ts` |
| Contacts and their roles (primary, billing, signer, site) | `clientContacts` | `clients.saveContact` / `removeContact` |
| The directory: one row per view a client is in | `clientViews` (derived, rebuilt by `refreshClient`, never edited, not exported) | `clients.directory` (server-side search, filters, sort, pages) |
| Properties, details by kind, crew / client / office notes, access | `properties` | `convex/clientProperties.ts`, `convex/properties.ts` |
| Visits | `jobs` (with `planId`, `planDate`, `skipped`) | `convex/jobs.ts`, `convex/lib/jobs/visits.ts` |
| Plans | `servicePlans` | `convex/servicePlans.ts`, `convex/lib/clients/plans.ts` |
| Agreements, proposals, files | Company Agreements (`agreements`, `agreementLinks`, `agreementFiles`) | `convex/clientDocuments.ts` reads them under each record's own access rule |
| Messages to the client | `messages` (purpose `customer_message`, plus Finance's invoice messages) | `convex/clientConversations.ts`, sent by `convex/messaging.ts` |
| Texts from the client | `inboundMessages` (excerpt only) | filed by `convex/inbound.ts` → `lib/clients/conversations.ts` |
| Internal notes | `clientNotes` | `clientConversations.addNote` |
| Money | Finance (`invoices`, `payments`, `refunds`, `invoiceCredits`) | `convex/clientBilling.ts` (the Owner, and anyone given Revenue; credits are the Owner's) |
| Open work, "Selestial is handling" | `tasks`, `approvals` | `lib/clients/signals.ts` |
| Deals, quotes, proposals, bookings, Sales plans | Sales (`salesOpportunities`, `salesQuotes`, `proposals`, `bookings`, `recurringPlans`) | `convex/clientSales.ts` reads them for the profile; changed in Sales (`/app/agents/sales`) |

## Statuses kept apart

- **Relationship** (prospect, active, paused, former) is not the record status (active, archived), and
  neither is the plan state (setup, active, paused, ended).
- **A visit** is shown as booking (booked, cancelled, completed), staffing (who accepted, how many still
  needed) and outcome, separately. Signing a proposal books nothing: its card says so.
- **Money** is invoiced, collected (less refunds), processing, overdue, owed but not yet due, credited, and
  estimated from booked visits. The estimate is labelled as not money owed.
- **Messages** show their real delivery state from the outbox: sending, waiting (quiet hours), scheduled,
  sent without confirmation, delivered, failed, not sent with the policy's words.

## Sending to a client

Every message goes through the one sending policy (`convex/lib/messaging/policy.ts`), when it is planned
and again when it goes: company suspended, agent paused, sender not ready, no usable address, do-not-contact,
no recorded permission, quiet hours. The composer shows the recipient, the address and the policy's answer
before anything is written, and the server refuses a send whose address changed since the person looked.

Permission is recorded against the client's own phone and email. A contact whose address is not the
client's has no permission record of its own yet, so the policy refuses it and the screen says why.

A reply or an opt-out from the client (or one of its contacts) stops every scheduled follow-up written
before it. Taking over stops the agents' follow-ups and refuses agent drafts until the conversation is
handed back; a person's own scheduled messages stay.

Texts from the client are kept whole with links removed, like every inbound text (the rule in `convex/inbound.ts`). Inbound email from clients is not received yet.

## Plans

`bookAhead` books every series day in the next 28 days that is not booked, skipped, paused or ended,
through `createVisit` (the body of `jobs.create`), at the plan's price, with `priceSource: "plan"`. A day it
cannot book opens one Dispatch task for the plan. A daily cron ("service plans book their visits ahead")
keeps the horizon full. Pausing, ending and changing "this and future visits" require the exact list of
booked visits the person saw; skipping one visit never rebooks that day.

## Access and privacy

- Access instructions and office notes: Owners and Managers, on the place's page (covered until pressed for) and the visit panel.
  Office sees that they exist. The assigned crew sees access on their own job page.
- They are excluded from directory search text, previews, the panel beside the list, Chat (for every role) and
  agreement prefill done from Chat or by Office.
- Billing queries are `ownerQuery` and check Finance's `read` capability. Payments are described by kind;
  card and bank details are never read.
- Erasure (`lib/trust/erase.ts`) clears contacts, notes and inbound texts; the data export includes the new
  tables except the derived directory.

## Chat

Attaching a client gives Chat what the profile shows that person: contacts, properties, plans, open work,
recent visits, whether a person has taken over, and billing for the Owner only. `draft_client_message`
returns a link that opens the draft in the client's Conversations; nothing is sent until a person sends it.

`read_client_conversation` gives Chat what was really said with a client, in order and once, from every place Selestial
keeps it (`lib/clients/said.ts`): its own texts and emails, what they wrote to Care, to Sales or to the company's number, and
what the team said in HighLevel. Words that never reached them are listed apart, with why. Access codes are withheld from
everyone, and invoice messages from everyone but the Owner. Sales, Care and Retention read a client through the same file.

The rules it reads by:

- **Whose words.** A number two clients share doesn't say which of them wrote, so its texts are left out of both, and the reader is
  told so. A reply typed in SMS is filed under the client when only one has that number.
- **Once.** The same words kept in two places within a minute are one line, and the fuller copy is the one shown.
- **How much was kept.** A text to the company's own number is stored whole, without links, since January 2, 2027.
  Before that it was the first 200 characters, and a longer one from then ends "[only the start of this text was kept]", so nobody reads it as the whole.
- **Who said it.** Words a team member typed when adding a lead are theirs, not the client's.

## Who needs someone (`lib/clients/needs.ts`, December 30, 2026)

The front of Clients leads with a count: "5 need you". It is only what waits on a person, one reason each, most pressing first:

| Why | What the record says |
|---|---|
| A visit is short of cleaners | It is in the next 14 days without its full crew, and is two days away or less, or Dispatch is not working on it (paused, handed over, stopped to ask, past its day). |
| Waiting for your yes | An approval about the client is pending. Told to Owners and Managers only. |
| A decision, or a person's work | A task that stopped to ask, one a person took or was handed, one for an agent that is paused or not built, or one past its day. |
| A deal's next step is late | The Sales pipeline's next action is past due. |
| Nothing set up yet | An active client with no address, no plan and no visit, or a plan never started. |

Work an agent has in hand is not counted, however open it is: it is on the client's Details under "Being worked on". The filters under
**Narrow it** keep the wider meaning of `companyAttention` (`lib/clients/signals.ts`), and say so. Someone who isn't a client yet can need
someone; they are in this count and never in the count of clients. A client who is put away or no longer served is in neither.

## Screens (redrawn December 30, 2026)

Plain white glass (`docs/design-system/10-violet-glass-cards.md`): each page leads with its answer, one box is outlined, and red is only
for late or failed. The old addresses all still open what they opened.

| Page | Address | What it leads with |
|---|---|---|
| Front | `/app/clients` | Who needs someone, first in the list, then everyone, with the one picked open beside it (`?open=`, and the older `?client=`). On a phone a press opens the client's own page. |
| Everyone | `/app/clients/all` | One list with what each has, what they need or what is next, and who looks after them. Owners and Managers can give several to someone, after seeing who changes. |
| New client | `/app/clients/new` | What you clean, who, how to reach them, and where if it is known. Anyone who looks like them is shown while typing and again before saving. |
| A client | `/app/clients/<id>` | Their last 12 months as a line, what is next, what they pay, what they last said, and what needs someone. Someone who isn't a client yet gets their offer and whose move it is; one who was put away gets the way back. |
| Visits | `…/services` (`?view=history`) | How many are booked, or done. Skipped and cancelled visits are in the list and are never counted as done. |
| Plan | `…/services?view=plans` (`&plan=`, `&new=1`) | How often and how much, over the four weeks it has booked. Skip, change, pause, start again and end. |
| Messages | `…/conversations` (`?channel=`, `?draft=`) | Who wrote last. One box writes a text, an email or a note. How a message was sent is one press on its time. |
| Papers | `…/documents`, and the older `…/services?view=quotes` | What is waiting on whom, then quotes and Sales, files, and what each visit was booked at. |
| Money | `…/billing` | What is owed. The Owner's; anyone else is told so. |
| Home | `…/properties/<placeId>`, or `…/properties` for several | What the place is like. How to get in stays covered until an Owner or Manager presses for it. |
| Details | `…/details` | People, what they like, who looks after them, private notes, work in hand, Quality, and what happened. |

`src/components/app/clients/`: `directory.tsx` (front), `everyone.tsx`, `list.tsx` (what both lists read), `panel.tsx` (beside the list),
`profile.tsx` (which page, the actions they share, `PartPage`), `overview.tsx`, `not-yet.tsx`, `year-line.tsx`, `services.tsx`,
`conversations.tsx`, `documents.tsx`, `sales.tsx`, `billing.tsx`, `credit.tsx`, `home.tsx`, `details.tsx`, `work.tsx`, `add-client.tsx`,
and `look.tsx`. The words are in `src/lib/app/client-words.ts`. Buildings keep their own pages (`building.tsx` and
`docs/commercial/04-pages.md`), with `properties.tsx`, `bits.tsx` and `parts.tsx`. View, filters, sort, the open client and the open visit
live in the address, and coming back returns to the same list, narrowed the same way, at the same place.

## Sales

The Sales workspace (`/app/agents/sales`) and Clients share the customer, property and visit
records:

- A customer or property added in Sales is filed into the directory at once (`refreshClient`), as a
  prospect until a visit is booked. Visits Sales makes (one-time bookings, plan visits, proposal turnovers)
  go through `visitBooked`, like `jobs.create` and online booking.
- The Recurring view counts a running Sales plan on a home; a visit a Sales plan made (`planVisits`) does
  not count as one-time work.
- "Needs follow-up" includes a deal whose next action is overdue.
- The profile shows deals (stage, milestone, owner, next action), proposals (version, sent, opened,
  expiry), bookings (booking, payment, agreement and time each in their own words), quotes, and Sales plans,
  each linking to its Sales page. An accepted proposal says plainly that it books nothing by itself.
- The three dots on Clients and on a client offer a visit, a Sales booking, a Sales proposal, or an agreement only.
  Someone who isn't a client yet is quoted or booked in Sales.
- Chat's client record lists open deals and Sales plans.
