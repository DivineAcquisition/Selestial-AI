# The pay pages

Finance → Team Pay (`/app/finance?tab=team-pay`). Built December 29, 2026 from the designs the owner picked: a front page and the pages it
leads to, in plain white glass, with ribbons that show money moving. How money moves is in [company-ach.md](company-ach.md) and
[connect-pay.md](connect-pay.md) and, from a company's own Stripe, [own-stripe-pay.md](own-stripe-pay.md); what an Owner does is in [connect-pay-owner.md](connect-pay-owner.md) and
[company-ach-owner.md](company-ach-owner.md).

## The pages

| Page | Address after `tab=team-pay` | What it answers |
| --- | --- | --- |
| Team pay | (nothing) | Where this month's pay is: to check, ready, on its way, held up, paid. The cards add up to the panel |
| Check a job | `view=check`, with `filter` or `earning` | What the customer pays, who gets what, what the company keeps, and planned against worked time. Approve it or change it |
| Pay run | `view=run` | Who gets paid, and what it comes to. The ones who can't be say why |
| Read it once more | `view=run&step=yes` | Who, from where, when and the fees, then the confirmation in full |
| One run | `view=runs&run=ID` | Where each payment and the money are, and what can be done about it |
| Past runs | `view=runs` | The newest four as papers, each saying who has it. The rest below |
| One person | `view=person&cleaner=ID` | A ribbon to each place their pay is, over their month as a ledger |
| Everyone | `view=people` | What each person is owed and the first reason any of it waits |
| Bank transfers | `view=bank` | The company's bank, and a ribbon to everyone it can pay |

`who=ID` on a pay run is that person alone. Older links (`filter`, `earning`, `cleaner`, `view=run`, `bank=returned`) still open the right page.
A contractor sees their own pay under **Pay** on their link: what is on its way and about when, then their month with one total.

When nobody new is ready and a run is under way, the Pay run page is that run.

## Rules

- **Nothing is chosen for the Owner.** The ticks beside names say who pressing Pay would review. The confirmation starts unticked, any change
  unticks it, and the server refuses a review that no longer matches.
- **Say only what is known.** "Sent" is never "paid": a payment counts once the Owner confirms it arrived. Money still with the company's bank
  is never called sent. A payment Stripe never answered about "needs a look"; it isn't called unpaid.
- **The page decides nothing.** What is short, what it costs and who is ready are worked out here only to say them early. The server works them
  out again before anything is sent.
- **White glass.** Plain white boxes with a soft shadow, a thin violet outline on one or two at most, and one solid violet button. No orange or
  green; red only for what is held up or didn't go through. `tests/team-pay/run.mjs` measures the colours and counts the buttons.
- **A ribbon is an amount.** One scale for the whole page, drawn from the cards' real places (`src/lib/app/pay-flow.ts`), and hidden from a
  screen reader: the amount is always written on the card. A dashed one is money that isn't moving. On a phone they are one trunk beside the
  cards. On Bank transfers they are all the same: they show who can be paid, not how much.
- **The ledger ends at what the server says is owed.** It is worked back from there (`src/lib/app/pay-books.ts`), so it can't disagree with the pay run.
- **Notes are read before they go.** "Send Jo the link" and "Ask Mia" show the exact words, go once, and follow the same sending rules as every
  other message (`convex/payTexts.ts`).
- **Bank transfers** appear only where they are open to the company. Everywhere else no pay page mentions them. There is no switch for them on
  the page: removing the bank is what turns them off, and Selestial opens them company by company.

## The parts

In `src/components/app/finance`: `team-pay.tsx` picks the page. `pay/` has one file for each (`home`, `check`, `run`, `run-page`, `runs`, `person`,
`people`, `bank`), what they share (`data`, `flow`, `look`, `books`, `split`) and what they open (`dialogs`, `pause`, `more`). `pay-ribbons.tsx` draws,
`pay-runs.tsx` holds the questions about a run, and `autopay.tsx`, `ach-setup.tsx` and `connect-setup.tsx` are as before. The glass is
`src/components/app/white-glass.tsx`. The contractor's page is `src/components/cleaner/my-pay.tsx`, over `convex/lib/finance/ownPay.ts`.

## Checks

`node tests/team-pay/run.mjs [screenshot-directory]` presses through the real pages in a browser over answers recorded from the real backend.
After changing one of their queries, record them again:

```
TEAM_PAY_SCREENS_OUT=tests/fixtures/teamPayScreens.json npx vitest run convex/teamPayScreens.test.ts
TEAM_PAY_CONNECT_SCREENS_OUT=tests/fixtures/teamPayConnectScreens.json npx vitest run convex/teamPayConnectScreens.test.ts
```
