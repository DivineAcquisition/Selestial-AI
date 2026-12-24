# Presenter demo: the scenarios

Seven scripted stories run on the Juniper Cleaning Co. dataset. Each is a list of steps in
`convex/lib/presenter/scenarios/<name>.ts`, played from the presenter console (Scenarios tab).

## How a scenario moves

Every step belongs to one of three kinds, shown as a badge in the console:

| Badge | Who acts | What **Advance** does |
|-------|----------|-----------------------|
| **Outside event** | A client, cleaner or applicant | Makes it happen through the door the outside world uses: an inbound text through the texting webhook (`internal.inbound.telnyx`), a quote, care or offer page through its signed link, a public form submission. The product handles it exactly as it would a real one. |
| **Agent** | A Selestial agent | Nothing is faked. Advance checks the agent's real work has landed (a draft, an approval waiting, an offer sent) and moves on; if not, it says "Still working". |
| **You** | The presenter (as the Owner) | Advance waits. You approve, review or decide in the normal app; the step completes when the product records your decision. Advance never approves anything for you. |

So a step only shows as done when the database says it happened. Starting or restarting a scenario uses fresh
fictional people (a new prospect, a new client, a new applicant) so repeating it never doubles anything, and a
saved step number stops two clicks moving it twice.

## The nine scenarios

| Scenario | Story | Human approvals kept | Detail |
|----------|-------|----------------------|--------|
| Sales | A text inquiry → priced quote → customer accepts on the quote page → booking → Dispatch offers the visit → cleaner accepts | You approve the quote | `scenarios-sales-retention.md` |
| Recruiter | An application → screening → interview → Owner-approved offer → agreement signed → onboarding handoff | You approve the offer | `scenarios-recruiter-marketing.md` |
| Dispatch | A visit is offered and accepted; the cleaner drops it; a backup is offered and accepts | None needed (Dispatch runs on its own here) | `03-presenter-guide.md` |
| Care | A client texts to move a visit; Care coordinates, you approve, the cleaner confirms the new time | You approve the change | `scenarios-care-quality.md` |
| Quality | A visit is reported done without photos; Quality asks for evidence; the cleaner sends it; you close the review | You close the review | `scenarios-care-quality.md` |
| Retention | After a first clean, you close the visit, approve a feedback request, the client replies, Retention hands a plan offer to Sales | You approve the request and make the offer | `scenarios-sales-retention.md` |
| Marketing | Business context → campaign package → your review → manual launch; example performance labelled as demo data | You review and launch | `scenarios-recruiter-marketing.md` |
| Prospector | Fictional clinics found and researched → buyer verified (one address can't be checked, so it isn't written to) → your first-email review → sent to the demo outbox inside sending hours → walkthrough reply → handed to Sales | You review the first email | `scenarios-prospector-team.md` |
| Team objective | You start a revenue goal with the team → Sales and Retention (former customers first) start together, Marketing prepares → Dispatch confirms room from the schedule → Marketing's launch waits on the 14-day checkpoint → you set the ad planning ceiling → you book a recurring plan and the result moves | You start it, set the ceiling and book the plan | `scenarios-prospector-team.md` |

Cross-agent handoffs that the product already makes are shown as they happen: Sales → Dispatch after a booking,
Retention → Sales for a recurring-plan offer, Recruiter → onboarding, Care → Dispatch for a moved visit, Prospector →
Sales for a walkthrough request, and the team objective's step order (Dispatch's check before Marketing's launch).

## What is prepared, and what is live

Agent wording in the demo comes from the product's deterministic ("mock") model path, chosen by the server on the
demo backend, so every run reads the same and nothing depends on a model provider being up. Agent runs an objective
starts take the same path (agents/runtime/providers/index.ts follows `preparedResponsesOnly`), so they finish on the
demo without a model key. The console header
says **AI: prepared**. A live-AI mode is not built in this phase.
