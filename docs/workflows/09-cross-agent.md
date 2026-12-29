# Across agents: a complaint holds a return offer

Phase 5's first cross-agent rule. No offer goes out over an unresolved concern, whichever agent holds the
concern: Retention, or Customer Care.

## The rule

A customer's **unresolved concerns** are:
- an open Retention recovery or continuity case;
- a complaint Care is handling (a `careRequests` row with category `complaint` that is still open), unless an open
  case above already counts it.

The second covers two moments:
- a complaint reported in conversation before its recovery case exists, or while that step waits for approval;
- a complaint Care is still settling with the customer after Retention has closed its own case.

A feedback request that is out is not a concern.

`openConcernsFor` in `convex/lib/retention/concerns.ts` reads both. It is checked at three points:

| When | Where | What happens with a concern open |
| --- | --- | --- |
| Preparing an offer | `reactivationCandidates` (`lib/retention/relationships.ts`) | Not eligible. The reason names the concerns and says when one is with Care. |
| Submitting it to Approvals | `submitAction` (`lib/retention/actions.ts`) | It stays with a person, does not go to Approvals, and the case says why. |
| Sending it, after approval | `carryOut` | Nothing is sent. The offer goes back to *proposed*, kept with the reason. This check comes before the evidence check, so the reason given is the concern. |

A recurring plan offer (`lib/retention/growth.ts`), which Retention hands to Sales, is held the same way at the same points.

A held offer is not lost. Once the concern is resolved, a person submits the same offer again from the case drawer.
It goes back to Approvals and is checked again before it is sent. Before this change, a held offer was *blocked*.
The case then read "already under way", and for 90 days "asked in the last 90 days", so the offer could never go.

## The demonstration

`convex/retentionComplaintHold.test.ts`, with Dana, a fictional former customer:

1. A return offer is prepared and waits in Approvals.
2. Dana texts "The bathroom still looks dirty from the last visit". Care takes it and opens the recovery case.
3. The offer is approved. Nothing is sent: the offer is back with a person, saying 1 open issue must be resolved first.
4. Retention closes its recovery case. Care is still handling the complaint, so submitting the offer again keeps it
   held, naming "a complaint Care is handling". Nothing reaches Approvals.
5. Care resolves the complaint. The same offer is submitted, approved and sent, once.

Without the Care check, step 4 lets the offer through. The test fails that way.
`retentionAgent.test.ts` keeps the single-agent case: a concern opened while the offer waits.
