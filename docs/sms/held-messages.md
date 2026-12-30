# Held messages

A message is held when it can't go now but might later: quiet hours, a texting registration still in review, a sender not
set up, the Owner's pause, a workflow on hold, a provider outage, or messaging funds. It keeps its words and is asked the
whole sending policy again before it goes (`convex/messaging.ts`, claim): a STOP, permission, the weekly limit, the plan,
the agent's level and quiet hours all decide again.

## They expire

Since December 23, 2026 a held message whose moment has passed closes as **not sent** at its next look, with the reason
"It waited too long to still be true" (`convex/lib/messaging/heldAge.ts`):

| Held for | Closes after |
| --- | --- |
| The Owner's pause, or a workflow on hold (a person was told these go when it ends) | 7 days |
| Anything else | 3 days |

The time counts from when the message was written, or, for one a person scheduled for later, from the time they chose. Until
December 29, 2026 it counted from when it was written, so a follow-up scheduled more than three days ahead never went.

Before this, nothing expired: the audit of December 22, 2026 found four texts held, the oldest for 11 days. On the first
look after this ships, any that are past their time close unsent. **None of them is released.** A text to someone who
said STOP is refused for that reason first, whatever its age.

A message can't go twice: only a queued or held row is ever claimed, claiming changes it, and a closed one is neither.

## Its look can be lost

A hold that ends by itself (quiet hours, sending hours, a pause with an end, a provider outage, billing not answering) has one
scheduled job that looks at it again. Since December 30, 2026 the time of that look is kept on the message (`nextTryAt`, set by
`heldUntil` in `convex/lib/messaging/planning.ts`), and every five minutes `messaging.sweepWaiting` finds the ones ten minutes
past it and has them looked at. They are asked everything afresh, exactly as their own job would have. A message that waits for
something else (an inbox to be connected, funds, a person) has no time and is left alone; when that wait ends, it is given one.
After a restore from a backup, anything due before the restore was settled is left to a person.

## Reading the queue

Staff › Operations › Testing Center › Messages waiting to go (`convex/heldMessages.ts`). Read-only. One line per reason
and channel: how many, the oldest, how many companies, who ends it and how. Never a recipient, a word of the message or a
company's name. There is no button to send them all, on purpose.
