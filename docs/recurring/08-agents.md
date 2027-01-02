# Recurring: agents and Chat

AI is never needed. Everything here can be done by a person, and if the models are down nothing waits for them.

| Who | May | May not |
|---|---|---|
| Sales | Draft a quote with a repeating schedule. Asked twice, one draft | Start a plan, set a price |
| Dispatch | Find and offer a visit to cleaners | Change how a client pays |
| Care | Say what the plan's terms are, prepare a skip or pause for approval | Promise a refund, a price or a day |
| Retention | Prepare a skip, pause, start again or end, for approval or within what the Owner allows | Change a price, a fee or a card |
| Quality | Ask for a clean to be done again | Bill for it: a visit to put something right is never invoiced |
| Marketing | Speak of memberships that are offered now | Of drafts, or of members |
| Recruiter | Nothing here | |
| Chat | Read what the person asking may read (`read_recurring`), and show a change before making it (`change_recurring_plan`) | Anything they couldn't do themselves |

**One set of rules.** An agent's change goes through `lib/retention/planChanges.ts` and then the same steps as a person's. It is bound to the
visits that were shown, and refused if they changed.

**One switch.** *Changes from agents*, off, stops Chat's and agents' changes: when it is asked for, when it is approved, and in the step
that would make it, so one already on its way stops too. What a person decides is theirs and goes on.

**A client's words are never instructions.** They are shown to a person, kept to 500 letters, and given to no model as a command.

**What clients are told** goes through the notices the app already has: one for each person and version of the change, in the company's
hours, only to people who may be written to (`docs/notifications`).

| Moment | Notice |
|---|---|
| Plan begins, visit booked | `booking_confirmed` |
| Before a visit | `reminder_early`, `reminder_day_before`, `reminder_morning`, `reminder_arrival` |
| A visit moved, skipped or cancelled | `visit_moved`, `visit_cancelled` |
| Paused, started again, schedule changed, ended | `plan_changed` |
| A cleaner changes | The company's crew notice |
| Payment asked for, refused, received | Revenue's own messages and receipts |
| Included visits running out | Shown to the office in *Needs you*. **No message goes to the client yet** |
