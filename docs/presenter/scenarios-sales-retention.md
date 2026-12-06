# Presenter demo: the Sales and Retention scenarios

What the presenter says and clicks at each step, where in the app, and how to recover. Both scenarios run on the
presenter demo only (`convex/lib/presenter/scenarios/sales.ts`, `retention.ts`). **Advance** in the presenter console
makes an outside event happen through the door the outside world uses (an inbound text, a customer's link page), or
checks that an agent finished. It never approves, reviews or decides anything for you: a step marked *You* waits
until you have done it in the normal app.

Keep the presenter console's **Outbox** open beside the app: every text the demo "sends" lands there, links included.

## Sales: a text inquiry becomes a booked visit

Starting state (made fresh on every Start/Restart): Sales asks before any reply or quote goes (*Reply and quote* on
"Ask me first"); follow-ups and booking an accepted quote run on their own; Dispatch offers new visits on its own.
A new prospect is chosen who has never texted Juniper (Nora Castillo first, then Elliot Brandt, Imani Brooks…, from
+1 512-555-0160 upward).

| # | Step | Who | What happens / what you do | Where |
|---|------|-----|----------------------------|-------|
| 1 | A new prospect texts for a price | Advance | Her text ("How much for a deep clean? 3 bedrooms, 2 bathrooms, house in 78704") arrives at Juniper's number through the texting webhook. | Outbox (inbound); Sales → Pipeline |
| 2 | Sales prices it and drafts the quote | Agent | Sales files the inquiry, matches it to the published **Deep clean**, prices 3 bed / 2 bath from the price list ($330.00) and prepares the quote text. *Say:* "It quotes only from what we published, and it asks me first." | Sales → Pipeline, open the deal |
| 3 | You approve the quote | **You** | Open **Approvals**, read the exact text (price, service, the link placeholder) and **Approve**. | `/app/approvals` |
| 4 | The quote goes out by text | Agent | The approved text with the private `/c/quote/…` link appears in the Outbox. | Outbox |
| 5 | The customer accepts on the quote page | Advance | The customer opens the quote link, picks the earliest open time (from tomorrow, inside the next week), gives the address and how to get in, and accepts. | You can open the same `/c/quote/…` link from the Outbox to show the page |
| 6 | Sales books it and hands the visit to Dispatch | Agent | The booking engine re-checks capacity, holds the time, confirms the booking, creates the visit and texts a confirmation. The deal moves to **Won**. | Sales → Pipeline; Outbox |
| 7 | Dispatch offers the new visit | Agent | Dispatch picks an eligible deep-clean cleaner and texts an offer. | Dispatch → Live jobs; Outbox |
| 8 | The cleaner accepts | Advance | The cleaner taps Accept on the offer link. The first visit is booked and staffed. | Client's page → Visits |

Background on every reset: five deals the Owner runs by hand, one in each stage (new, qualifying, quoting, won,
lost), so the Pipeline looks like a normal day (`salesDeals: 5` in the reset counts).

Things to know:
- The new client appears in the app under her **phone number**: the product does not copy the name typed on the quote
  page onto the client record (it is on the accepted quote as the signature). Rename her on the client page if you want.
- If Advance says "Still working" at step 2 for more than a few seconds, the agent asked a question instead of quoting
  (it should not with this text). Restart the scenario.
- If you **decline** the quote at step 3, the scenario cannot continue. Restart it: a new prospect texts in.
- A quote reminder is scheduled for a day later; it only goes out if you leave the scenario half-way for a day.

## Retention: a first clean, a permitted follow-up, a recurring plan offer

Starting state (made fresh on every Start/Restart): a new client (Ava Sinclair first, then Nina Whitcomb, Lucia
Ferreira…, from +1 512-555-0180 upward) whose first clean, a one-time Standard home clean, was yesterday morning
(Saturday when today is Monday). She ticked "Text me about my visits" on the booking form, so service texts are
permitted and recorded in Consent; she prefers texts. Sam Whitaker reported the visit done; it waits for your review.
Feedback requests are "Ask me first"; handing a recurring-plan offer to Sales runs on its own (Retention names no price).

| # | Step | Who | What happens / what you do | Where |
|---|------|-----|----------------------------|-------|
| 1 | You review her first visit and close it | **You** | Open the review task "Review the completed visit for Ava Sinclair…" (or her client page → Visits → the visit), read the crew's report and **Close the visit**. *Say:* "Submitted isn't approved; a person closes the visit, and that's what tells Retention." | `/app/approvals` or `/app/clients/<id>` |
| 2 | Retention drafts one feedback request | Agent | Retention opens a first-service follow-through: scope and preferences are on record, she may be texted, and one short feedback request is drafted. | Retention, the case panel |
| 3 | You approve the feedback request | **You** | Open **Approvals**, read the exact text, **Approve**. *Say:* "Only clients who agreed to texts are asked, once, and only after I approve." | `/app/approvals` |
| 4 | The request goes out by text | Agent | The text with her private `/c/care/…` feedback link appears in the Outbox. | Outbox |
| 5 | She answers: five stars | Advance | She opens the link and rates the clean 5 of 5 with a comment, through the feedback page. | Open the `/c/care/…` link from the Outbox to show the page |
| 6 | Retention hands her to Sales | Agent | Five stars, nothing wrong, one-time client with no plan: the follow-through closes and a **recurring-plan offer** goes to Sales as a task, with no price in it. | Retention → Continuity & renewals |
| 7 | You make the offer for Sales | **You** | Open the Sales handoff "Offer Ava Sinclair a recurring plan…" (Approvals, or the Sales page), and **mark it done** with what was offered and what she said. | `/app/approvals` |

Things to know:
- After step 7 the Retention case moves to "watching for a plan" at its next reconciliation (every ten minutes), not at
  once. It closes as *recurring plan started* only when a recurring plan is on her record.
- If you send the visit **back** instead of closing it at step 1, Retention is not told; restart the scenario.
- If you **decline** the feedback request at step 3, nothing is sent and the scenario cannot continue; restart it.

## Restarting and resetting

Restart makes new starting records (a new prospect, a new client with a new first visit), so nothing from an earlier
run is reused or texted twice. Each scenario has twelve fresh people; after twelve restarts on one demo company, reset
the demo.
