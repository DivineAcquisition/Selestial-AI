# Presenter demo: the Care and Quality scenarios

This page covers each step of both scenarios: what to say, what to click, where in the app to do it, and how to recover. Both scenarios run on the
presenter demo only (`convex/lib/presenter/scenarios/care.ts` and `quality.ts`).

**Advance** in the presenter console makes an outside event happen through the same door the outside world uses: an inbound text to
Juniper's number, or a cleaner's private link page. It can also check that an agent finished. Advance never approves anything for you.
A step marked *You* waits until you have done it in the normal app.

Keep the presenter console's **Outbox** open beside the app. Every text the demo "sends" lands there, links included.

## Care: a client moves a visit

Each Start or Restart sets up the following fresh:

- **Care's Playbook** holds Juniper's notice rule: 24 hours' notice to move or skip a visit. The seed puts it there on every reset.
- **Moving a visit** is set to "Ask me first".
- **A client gets a new Standard home clean.** It is at 1:00 PM, two to five weekdays from today, at her usual price, and Dispatch
  staffs it.
- **The client is the first on this list who has never written to Care:** Jasmine Cole, then Henry Abbott, Isabel Ortega, Ryan
  Delacroix, and so on.
- **Restart sets the earlier attempt aside.** Its open Care request is closed as "set aside" and its approval expires. Nothing is
  doubled.

| # | Step | Who | What happens / what you do | Where |
|---|------|-----|----------------------------|-------|
| 1 | The client texts to move her visit | Advance | "Hi, it's Jasmine. Can we move Thursday's cleaning to Friday? Something came up at work." arrives at Juniper's number through the texting webhook. | Care → Requests; Outbox (inbound) |
| 2 | Care texts back open times | Agent | Care finds the visit, checks the 24-hour notice and Dispatch's capacity, and texts two open times on Friday ("Either work?"). *Say:* "Nothing has moved yet. It only offers times we can actually staff." | Care → Requests, open the request; Outbox |
| 3 | The client picks a time | Advance | She answers "1 please" or "2 please". The scenario picks a time her cleaner can still work, so the cleaner stays the same. The console shows which time she picked. | Outbox (inbound) |
| 4 | Approve the move | **You** | Open **Approvals** and read Care's summary: same service and price, old time, new time. Then **Approve**. *Say:* "Moving a visit changes the schedule and the crew's day, so it asks me first." | `/app/approvals` |
| 5 | The visit moves and the client is told | Agent | The move re-checks capacity and moves the visit at the same price. The client gets "Done, your visit is moved to … Same service and price." The cleaner's place for the old time ends, and she is asked again for the new time ("the job you accepted for … has moved, so please don't go then"). | Schedule, the visit's drawer; Outbox |
| 6 | A cleaner is asked for the new time | (**You**, rarely) | This step normally passes by itself. If the cleaner could no longer make the new time, Dispatch reopens the place and asks you before offering someone else. In that case, approve Dispatch's offer in Approvals. | `/app/approvals` |
| 7 | The cleaner accepts the new time | Advance | The cleaner taps Accept on the new offer link in her text. | You can open the `/c/offer/…` link from the Outbox to show the page |
| 8 | Confirmed at the new time | Agent | The visit is staffed at the new time, and Care's request is resolved with the whole thread on it. | Schedule, the visit's drawer; Care → Requests |

How to recover:

- **Advance says "Still working" at step 2 for more than a few seconds.** Care asked a question instead of offering times (it
  should not with this text). Restart.
- **You decline the move at step 4.** The visit stays where it was, and the scenario cannot continue. Restart: the
  next client on the list texts in.
- **You open Approvals during step 5.** You may briefly see nothing pending. That is normal: the move already happened.

## Quality: a missing photo is asked for and supplied

Each Start or Restart sets up the following fresh:

- **Juniper's quality standard is published.** It requires every checklist item to be done, plus at least 2 after photos (kitchen and
  main bathroom).
- **Quality re-reviews quickly.** Its "wait for more evidence" time is set to 0, so it reviews again about a minute after new evidence
  arrives. The product's minimum wait is one minute.
- **Asking a cleaner for evidence** is set to "Ask me first".
- **A client gets a new Standard home clean today.** It starts within the next two hours, inside business hours, with a three-item
  checklist, and a cleaner accepts it. The client is the first on this list without a visit today: Sofia Martinez, then Amara Nwosu,
  Claire Dubois, and so on.

**Start it while Juniper is open: Mon–Sat 8:00–19:00, Sun 10:00–15:00.** Outside those hours, Start says why it cannot start. A
visit can only be offered before it starts, so the scenario cannot use a visit that already happened.

| # | Step | Who | What happens / what you do | Where |
|---|------|-----|----------------------------|-------|
| 1 | The cleaner does the visit and submits it | Advance | Through her job link, the cleaner does the following:<br>- checks in<br>- ticks the three checklist items<br>- adds a before photo and **one** after photo<br>- submits the visit as complete | Schedule, the visit's drawer |
| 2 | Quality reviews the visit | Agent | The checklist is done, but only one of two after photos is there. The review recommends *request information*, and Quality prepares one focused request. *Say:* "It checks against our written standard, and it asks for the missing thing, not who's at fault." | Quality → Reviews; the visit's drawer |
| 3 | Approve Quality's request | **You** | Open **Approvals**, read the request (which visit, what is needed, the private-link placeholder), and **Approve**. | `/app/approvals` |
| 4 | The request goes to the cleaner | Agent | The cleaner gets one text: "… needs one more thing from the visit …" with a private `/c/quality/…` link. | Outbox |
| 5 | The cleaner adds the missing photo | Advance | The cleaner opens the link and uploads one more after photo through the request page. | You can open the `/c/quality/…` link from the Outbox to show the page |
| 6 | The review updates | Agent | **About a minute later**, Quality reviews again. The request is *satisfied*, the evidence is complete, and the review recommends *approve*. *Say:* "It still doesn't close the visit. A manager does." | Quality → Reviews; the visit's drawer |

How to recover:

- **Advance says "Still working" at step 6.** Wait a minute, then Advance again.
- **You decline the request at step 3.** No text goes out, and the scenario cannot continue. Restart: the next client on the list gets
  a visit.
- **You restart after step 3's approval is already pending.** The earlier attempt's request stays in Approvals, so you will see two
  requests. Approve the newest one, which is for the new client, and decline the other.

Background on every reset, under Quality → Reviews (counted as `qualityStandards: 1`, `qualityReviews: 4`, `qualityRequests: 1`):

- Four recent visits, each with before and after photos, reviewed against the standard and approved, each with a short note.
- Yesterday's newest unreviewed visit is missing one after photo. A request for "1 more after photo (the main bathroom)" was already
  sent to its cleaner, and its private link is in the Outbox.

Things to know:

- **No model looks at photos.** The review counts photos of the right kind against the standard. It does not judge what is in them.
  The demo photos are tiny generated images.
- **Quality's case reader is off.** It only reads case evidence, it is off by default, and on the demo it uses the prepared
  (rule-based) reader.
