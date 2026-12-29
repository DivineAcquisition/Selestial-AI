# Recurring autopay for contractor ACH

A standing authorization an Owner gives once: pay these contractors, at these banks, up to these amounts, on this schedule, until canceled. Built on [company-funded ACH](company-ach.md), and useless without it.

**Off by default.** It runs only where `ACH_AUTOPAY` is exactly `on` in the Convex deployment, `ACH_SEND` allows sending, and an Owner has authorized a plan. One-time runs never depend on `ACH_AUTOPAY`.

It is not the review reminder. `payReleaseSettings` and `remindSweep` never pay, and no reminder was or is turned into an authorization.

## What an Owner agrees to

Weekly, every two weeks or monthly, at a time on the company's clock, from a first payday that hasn't passed, until canceled or until a last payday. For each contractor a limit per payday, and one limit for the whole payday including fee buffers.

`payAutopay.authorize` needs the Owner, signed in within the last ten minutes, not impersonated and not Selestial Support, ticking a box that starts empty and is tied to exactly what was shown. It writes one row in `payAutopayAuthorizations`, with the words they agreed to. That row is never changed. An edit or a resume writes the next revision. The Owner can read them all.

## What a payday does

`payAutopay.sweep` runs every five minutes and finds due plans by index. `occur` works one payday, once: moving the plan to its next payday, writing the payday's row and opening the run are one transaction.

1. **Selects** pay the Owner already approved by the payday's moment, for work completed through the day before, including older amounts still owed. It leaves out and lists: paused or disputed pay, tips nobody reviewed, visits that never finished, pay approved after the cutoff, and anyone whose bank or status changed. New hires are never included.
2. **Checks limits.** Over a contractor's limit, the payday's limit or the company's run limit, **nothing** is sent. It is never trimmed or split.
3. **Opens an ordinary run** with `openRun`, so the reservation, funding check, one-at-a-time sending, reading back and history are the same as a one-time run.
4. **Is asked again before every transfer**: the switch is on, the plan is active, and it still stands on the same authorization.

Paydays are counted from the first one. Weeks keep their weekday, 9 AM stays 9 AM when clocks change, and the 31st uses a short month's last day and then comes back. A time the clocks skip over runs just after the jump.

| Payday shows | Why |
|---|---|
| Processing, Sent, Partly sent… | The run's own state, from its transfers |
| Nothing owed | No approved pay. The plan goes on |
| Skipped | The Owner skipped it. What was owed goes on the next one |
| Not sent | Over a limit, a switch was off, or the authorization no longer holds |
| Missed | It couldn't start within an hour. Nobody is paid late, and several missed paydays never go out together. What was owed goes on the next one |

## What pauses it until the Owner reviews it

A different paying account, deployment, mode, fee buffer or time zone, or the authorizing Owner no longer being an Owner who can pay. One contractor's changed bank leaves out only that contractor.

## Stopping

- **Pause** or **Cancel** (Owner): at once. Transfers Stripe hasn't been asked for are canceled and owed again. Those already requested are followed as usual. Resuming is a new review.
- **Skip next payday** (Owner): that one only.
- **Unset `ACH_AUTOPAY`** (operator): every company's autopay on the deployment stops, one-time runs carry on. Each payday is written down as *Not sent*. Setting it back resumes plans still active, from their next payday.
- **Unset `ACH_SEND`**: stops both.

## Before turning it on anywhere

- [ ] One-time ACH has passed every sandbox step in [company-ach.md](company-ach.md) and has been used for real by this company.
- [ ] Counsel has approved the authorization wording (`drafted` in `convex/payAutopay.ts`) and how long it is kept.
- [ ] In the sandbox: a payday, a skipped one, one over its limit, one short of funds, a pause during a run, and a changed bank.
- [ ] Explicit authorization to switch it on, separate from the one for one-time ACH.

Tests: `npx vitest run convex/lib/finance/autopay.test.ts convex/teamPayAutopay.test.ts`.
