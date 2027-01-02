# Recurring: letting people have it

A proposal. Nothing here has happened, and each step waits for Malik's yes. Moving on is never automatic.

| Step | Who | Live charges | At least | Move on when |
|---|---|---|---|---|
| 0 Provider test mode | Selestial, a Stripe test account | None | Every line of `07-testing.md`, "Provider sandbox" | All pass, and what Stripe lists equals what Recurring shows |
| 1 Inside Selestial | An internal company on a deployment of its own, texts and email to staff only | None | 5 working days, one month-end | No open difference, nothing booked twice, every signal at `/staff/recurring` at None or explained |
| 2 Novara | One company, *Charging saved cards* as it is for it today | As today | 2 weeks, one month-end | The dry run was read by Malik; each of its plans matched by hand; no difference; the owner can do their day in it |
| 3 Three to five companies | One with contracts, one with memberships, one with over 250 repeating clients | As each has today | 2 weeks | The same, for each |
| 4 Ten to twenty-five | Chosen | As today | 2 weeks | The same, and support asks under 1 a week for each company |
| 5 Everyone | In fifths | As today | | |

**Before each step:** `recurringSweep:startDryRun` for each company, read by a person. Backup under 15 minutes old. Who is on call, by name.

**Stop, and switch charging off for the company, if any of these:** a card charged twice, a difference nobody can explain, one company's data
seen by another, a visit booked twice, a message sent twice.

**Going back:** the switch first, then `RECURRING_WORKSPACE`, then the code (`03-controls-and-rollback.md`).

**Opening it for some:** set `RECURRING_WORKSPACE=chosen`, then for each company
`npx convex run recurringSweep:open '{"companyId":"<id>","on":true,"reason":"Pilot"}'`. Nothing is kept or shown for the others, and their Owners
can't open it themselves. `on` opens it for everyone, for step 5.
