# Customer portal: the plan

Written January 1, 2027. **Nothing here is built.** It starts after the reliability phases 0 to 3, when the Owner says so. Until then
the plans page keeps saying the customer portal isn't built (`customer_portal`, `built: false` in `convex/lib/billing/catalog.ts`).

## What it is for

A homeowner opens one page and sees their next visit, what they owe, and how to change something, without calling the office.

BookingKoala offers its customers a login, and the first trial company left for it. What we should copy is the
convenience, not the password: people forget a password for something they open four times a year.

## What customers can already do

Each of these works today, on its own private link, and the portal would bring them together instead of writing them again.

| Customer wants to | Today | Code |
|---|---|---|
| Book | The public booking page | `bookingPublic.ts` |
| Pay an invoice | A link per invoice | `pay.ts`, `/c/pay` |
| Save a card for a hold | A link per visit | `paymentHolds.ts`, `/c/protect` |
| Accept a quote, sign an agreement | A link each | `/c/quote`, `/c/sign` |
| Ask to move a visit, change or stop a recurring plan, report a problem, give feedback | A link per visit | `retentionCare.ts`, `/c/care` |
| See several sites, schedules, reports and invoices | Business clients only | `commercialPortalPublic.ts`, `/c/facility` |

What is missing for a homeowner: one place, their history, their receipts, and managing their saved card.

## Signing in

**Recommended: a private link, and a code for anything sensitive. No password.** The cleaners' portal already works this way
(`portalLinks`, `portalCodes`), and it is tested.

1. The link is in every confirmation, reminder and receipt. It opens visits and requests.
2. Invoices, receipts, the saved card, door codes and any change to contact details ask for a 6-digit code first, sent to the phone or
   email **already on file**, never to one typed on the page. It lasts 10 minutes, 5 tries, and unlocks that browser for 30 days.
3. Someone who lost the link types their email or phone at `/my/<company>`. The answer is the same whether or not it is known, so
   nobody can use the page to learn who the company's customers are.
4. Links end when a client is archived, merged or erased, and the office can end one at once.

Not recommended: accounts with Clerk. Every homeowner would count as a user there, and a company's customers would be mixed with its staff.

## What the first version has

| Page | Shows | Can do |
|---|---|---|
| Home | Next visit, what is owed, anything waiting for an answer | Pay, answer |
| Visits | Coming and past visits, arrival window, cleaner's first name, photos the company shares | Ask to move, skip or cancel; book again |
| Plan | What repeats, how often, the price | Ask to change, pause or stop, with what follows said first |
| Money | Invoices, receipts, credit, saved card | Pay, download, replace or remove the card |
| Details | Address, access notes, pets, who to contact, text and email choices | Change; access notes are never shown back in full |
| Help | Messages with the office | Write; Care answers as it does today |

**Asking or doing.** A change is a *request* that the office answers, unless the company turns on "customers can do this
themselves" for it. Then the rules it already has decide: notice, hours, capacity, and the late-cancellation fee, said before the yes.
Everything goes through the same functions the office uses (`servicePlans`, `calendarMoves`, `visitChange`), so the calendar, crew
messages and invoices can't disagree with the portal.

Left out of the first version: tips, referrals, gift cards, a phone app, several people per home.

## New records

- `customerLinks`: company, customer, `publicId`, expiry, ended, unlocked until. The same shape as `portalLinks`.
- `customerRequests`: company, customer, what about (visit, plan, details), state (`waiting`, `done`, `declined`, `withdrawn`), the
  office's answer. One open request for the same thing.
- `portalSettings` on the company: on or off, what customers may do themselves, which photos are shared.

No copies of visits, invoices or cards. Every read is by company **and** customer, through one guard (`customerLinkQuery`,
`customerLinkMutation`, beside `linkQuery` in `convex/lib/builders.ts`), and never by an id from the address alone.

## Order of work

Each is one pull request, switched off until the last.

1. Links, codes, the guard and "send me my link". Tests: another company's and another customer's records, ended and expired links,
   guessing codes, asking for unknown addresses.
2. Home and Visits, reading only.
3. Requests, and the office answering them in Approvals and on the client's page.
4. Money: invoices, receipts, the saved card (Stripe and Square).
5. Plan and Details.
6. Doing it themselves, one switch at a time: skip, then move, then cancel.
7. Links in messages, the company's own look, the settings page, a guide. Turned on for one company, then everyone.

Done means: the first-day check (`tests/trial-owner`) also opens the portal as that day's customer, on a phone, moves the visit and
pays the invoice; WCAG AA; and no page depends on JavaScript having loaded to say what is owed.

## Risks

| Risk | Answer |
|---|---|
| A forwarded link shows someone's home and door code | The link alone shows visits, not money or access notes; those ask for the code |
| Customers cancel more easily | Requests first; the company's notice and fee rules shown before the yes |
| The office misses a request | It is an approval like any other, with the same reminders |
| A phone number shared by two clients | The code goes to the address on the record the link names; "send me my link" sends one per client |

## Decisions for the Owner

1. **Which plan has it?** It is listed under Expand only. BookingKoala customers will expect it. I recommend the first version in
   Operate too, with the company's own domain staying in Expand.
2. **Requests first, or changes by themselves from day one?** I recommend requests first.
3. **May customers see the cleaner's first name and photo?** I recommend the first name only, and the company can turn it off.
4. **A late-cancellation fee, charged by itself?** I recommend no in the first version: it is said, and the office decides.
