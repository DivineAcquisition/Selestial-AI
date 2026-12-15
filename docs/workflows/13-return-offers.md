# Retention: invite former customers back

Retention's first workflow, built on the canvas in Retention's Playbook under **Workflows**
(`/app/agents/retention/playbook#workflows`). Like the others, it changes nothing until staff turn on Workflows for
the company and the Owner publishes.

## What Retention already did, and what is now the Owner's to set

Without the workflow, a person finds a former customer in Re-engagement and writes each return offer. Retention
already decides who is eligible (`lib/retention/relationships.ts#reactivationCandidates`):
- contactable for marketing, and not someone who asked not to be contacted;
- a completed service on record;
- no open concern or complaint;
- no offer in the last 90 days.

It also holds any offer while a concern is open ([09-cross-agent.md](09-cross-agent.md)).

The workflow lets Retention prepare the offers itself, once a day, under the Owner's rule in
`companies.returnOfferRule`:

| Setting | Meaning | Limits |
| --- | --- | --- |
| `afterDays` | Days since their last completed service before they are invited | 30 to 365, whole days |
| `perWeek` | The most offers Retention prepares in any seven days | 1 to 25 |
| `followUpDays` | If set, one follow-up this many days after the offer with no answer | 3 to 30, whole days; or none |

A first draft starts at 60 days, 5 a week, no follow-up.

What stays fixed, whatever is drawn:
- **Every offer, and the follow-up, waits for a person in Approvals**, whatever `retention.reactivation_offer` is
  set to (`lib/retention/actions.ts#submitAction`, `WORKFLOW_OFFER_ASKS`). Publishing the rule approves no message.
- Eligibility is Retention's own and is never relaxed. Customers who chose to cancel are left to a person, who can
  answer why they left.
- The words are Retention's standard ones (`offerWords`, `followUpWords`). They name no price, discount or anything
  free, and `NEVER_OFFERED` checks them again before anything is prepared.
- Never more than one follow-up, and none after they answer or book.

## Running

- `retentionWork.ts#sweep` queues one `return_offers` run per company per local day while the rule is published and
  not paused (`returnOfferPinFor`).
- The run (`prepareWorkflowOffers`) counts the offers pinned in the last 7 days. It then prepares offers for the
  eligible customers who have been gone longest, up to `perWeek`. Each case is pinned to the revision
  (`retentionCases.returnOfferRule`), and later publishes don't change it.
- Once an offer is approved and sent, the case waits `followUpDays` (or Retention's usual quiet days when there is no
  follow-up). Then `lib/retention/recovery.ts#followUpOffer`:
  - if they wrote back after the offer, the case comes to a person and nothing more is sent;
  - if a visit is booked, it waits until after the visit;
  - otherwise, with a follow-up set, it prepares the one follow-up for approval.
- After the last wait with no answer, the case closes as no response.
- A paused workflow prepares nothing new. Cases already open keep their pin. Deleting the workflow clears
  `companies.returnOfferRule`.

## The canvas

The palette offers only Retention's real steps:

| Group | Item |
| --- | --- |
| Trigger | Retention looks daily (always here; days since the last service and offers a week) |
| Comms | Prepare the return offer (always here) |
| Actions | You approve it (always here; two ways forward: They answer or book / No answer) |
| Timing | Wait (days with no answer; at most one) |
| Comms | Send one follow-up (at most one) |
| Endings | With you; No answer |

`src/lib/app/builder/returnOffers.ts` compiles the drawing into `{ afterDays, perWeek, followUpDays }`. Add puts the
Wait right after the approval and the follow-up after the Wait, in either order. It refuses these in words:
- a follow-up with no Wait before it;
- a Wait with no follow-up after it;
- anything between the offer and the approval;
- the answered way going anywhere but With you.

Then the backend's own checks run (`returnOfferProblem`).

## Test run

`lib/workflows/returnOffersSim.ts` walks a fictional former customer (Sam Rivers, +1 555 010 0177) through seven
cases:
- not gone long enough yet;
- no answer;
- a reply;
- a booking;
- a complaint open at approval;
- an offer you decline;
- someone who chose to cancel.

It checks the words against `NEVER_OFFERED`. It also checks that nothing is sent unapproved, that there is at most one
follow-up and none when none is set, that nothing is sent after a reply, and that nobody who chose to cancel is sent
an offer. It reads and writes nothing.

## Where else it shows

- **All workflows** lists the offers in progress, with a link to the case in Re-engagement and Take over or Hand back
  to Retention (`retentionAgent.takeOver`, `retentionAgent.handBack`).
- **Chat:** `draft_return_offers` edits the draft under `retention.app_action`. Publishing still needs the Owner's
  button.

## Tests

- `convex/workflowsRetention.test.ts` (5)
- the return-offer contract in `catalog.test.ts`
- `src/lib/app/builder/builder.test.ts`
- `src/lib/app/return-offer-flow.test.ts`
- three harness checks (Retention Workflows Outline, Retention Workflows canvas, All workflows Take over)
