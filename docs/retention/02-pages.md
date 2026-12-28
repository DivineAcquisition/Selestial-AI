# Retention: small pages, one row a client

Built December 28, 2026, from the owner's choice of sketches ("small version 3"). The owner asked for no big banners and no big
selection cards: **the top is one short sentence, a client is one row, a choice is a small pill, and everything else is one press
away** (docs/design-system/09-one-answer.md, "Small pages"). No rule, price, permission or message changed.

| Page | Answers | Behind it |
| --- | --- | --- |
| `/app/agents/retention` | Who to look after: cases waiting on a person, commitments past their deadline, and what the records show that nobody has picked up, each once | Pills narrow it (Put right, Keep on schedule, Renew, Ask back; one with nothing in it isn't shown). Small links: Recovery, First visits, Plans and renewals, Ask back, How cases ended, The numbers, Set up. The chat is on the page. `?view=operations` shows the same home inside Overview, Activity, Performance and Controls |
| `.../needs-attention` | Every case waiting on a person, and every signal, with those already in a case | A row unfolds to where the evidence comes from, what isn't known and what is suggested |
| `.../recovery` | How many concerns are open | Search, the closed ones, Open a case |
| `.../continuity-renewals` | Whether the plans match the records | Service beside billing on one row; Change and the customer's link; payments, renewals and what the checks can't see |
| `.../re-engagement` | How many former clients may be asked | A row unfolds to their history; the message is written in the row |
| `?case=` on any of them | One case, in the panel | The next step first, with its press on one violet line; what we know; then folds for why, the client, other agents, whether it worked, Ask Retention, and history |

## A row's press

The server says which one step a case waits for (`press` on a case in `convex/retentionAgent.ts`), so the row never guesses:

| `press` | The button | Who gets it |
| --- | --- | --- |
| `take` | Take over: a serious concern no person has yet | Anyone who may open the case |
| `set_pay` | Set pay: a correction is ready and has no crew pay | The Owner. Others see Open |
| `approve` | Review: something waits in Approvals | Owners and Managers. Others see Open |
| none | Open | Everyone |

`said` is what the client reported, in the words it was recorded in; the row shows it in quotes. A case with none says what it needs.

## The pieces

`src/components/app/screens/retention/rows.tsx`: `SmallHeadline`, `Rows`, `ClientRow`, `CaseRow`, `SignalRow`, `Pills`, `SmallLinks`,
`Part`, `NoneYet`, `Fold`. If another agent takes this look, move them to a shared folder rather than copying them.

## Checks

`src/components/app/screens/retention/retention.test.tsx` (who gets which press, that nothing is lost, the empty and paused pages),
`convex/retentionScreens.test.ts` (what the server says; with `RETENTION_SCREENS_OUT` it writes the records the drawings use),
`node tests/visual/retention.mjs` (presses through the pages in a real browser) and `node tests/visual/app.mjs <dir> retention-`.
