# Prospector's five views: review before any release

January 2, 2027. What [08-five-views.md](08-five-views.md) describes, checked on branch `claude/eager-clarke-du6znb`, from commit `42c5ee56`.

**Touched for real: nothing.** No message, no payment, no purchase, no customer record, no production read or write, no deploy. Every provider was a
stand-in. The one thing read from outside was Overture's public release files, to try the loader.

## Verdicts

"Ready for review" means every check that applies was run and passed here. It is not a decision to release.

| Part | Verdict | What is missing |
| --- | --- | --- |
| Five views, old links, roles, Chat | **READY FOR REVIEW** | Firefox, Safari and a real phone: see "Not run" |
| Single contact lookup at today's prices | **READY FOR REVIEW** | The same, and a real Hunter answer |
| Business directory | **READY FOR REVIEW** in a test workspace | A load into a real backend |
| Everything off: no change for anyone | **READY FOR REVIEW** | Nothing |
| Public bids from SAM.gov | **BLOCKED** | Its fields were never checked against the real service, and there is no key |
| The wallet's ledger | **BLOCKED** | Many writing at once on a real Convex backend, and approved prices |
| Buying packs | **BLOCKED** | No product, no price and no signed event to connect; the owner's decision |
| Release to everyone | **BLOCKED** | All of the above, a phone in someone's hand, and a load test on a staging backend |

## What ran


## Every address Prospector had

With the views on. With them off, every row opens what it always did, and the four new addresses open the page they came from.

| Address under `/app/agents/prospector` | Opens |
| --- | --- |
| `/` | Discover |
| `?view=operations` (overview, start, resume) | The fuller page, as before. Resume and review are also in the strip and in Campaigns |
| `?view=activity`, `/activity` | More › Activity & receipts |
| `/accounts` and `?account=`, `?view=all, working, sales, set_aside` | Accounts, the same cuts, with the record beside the list |
| `/accounts?view=spotted` | Opportunities, once, with everything else the link named |
| `/accounts?view=call`, `/calls`, `/calls/[id]` | Accounts › Call, and that call, as before |
| `/accounts?view=visit`, `/visits`, `/visits/[id]` | Accounts › Visit, and that visit, as before |
| `/campaigns/[id]` | The same page and drafts |
| `/campaigns` | New: every campaign, where it stands and its next step |
| `/conversations` and `?account=` | Replies |
| `/playbook`, `/strategy` | More › Playbook |
| `/walkthroughs` | Playbook › Walkthrough hours |
| `/guide`, `/example` | More › Help |
| `/opportunities`, `/sources` | New |

| Person | Looks | Saves, sets aside, hands to Sales | Finds a contact | First paid step, campaign approval |
| --- | --- | --- | --- | --- |
| Owner | Yes | Yes | Yes | Yes |
| Manager | Yes | Yes | After the Owner's first | No, and is told why |
| Office staff | Yes | No | No | No |

A company whose plan leaves Prospector out sees and can call none of it, as before.

## Credits

| Scenario | Result |
| --- | --- |
| 500, then ten new contacts, ten repeats, ten misses | 380 left |
| Ten of the month's and five bought, one contact | Three bought left. A failure gives back ten and five, once |
| 500 asked for at once and 100 repeats, with 500 credits | 41 set aside, 492 in all, 8 stay |
| A trial's 50 | Four contacts, 2 left, the fifth refused before any source is asked. No second trial |
| Work under way when the month turns | Paid by the month it began in. What comes back ends with that month |
| A renewal heard early, twice, late, or with its payment failing | One month's credits, once the payment is good |
| A pack's event twice, late, for another amount, currency, pack or company, or in live mode | One pack, or none and why |
| A refund, whole or part, before or after use, before its own payment | Takes back what is left, never below zero, once |
| The wallet switched off with work under way | It finishes on the wallet. New work is on today's credits, whose count never moved |
| 450 random steps on three seeds | Agrees at every step with a second count kept apart |

Today's credits: the brief's two tests pass unchanged, and the same lookups still cost 2 and 1.

**What the prices would mean, on the brief's own assumption.** At $0.0075 a credit, a month's 500 would cost $3.75, and the packs would keep 87%, 85% and 83%
before card fees, support and everything else. Nobody has measured that cost. What a Hunter credit really costs isn't set (`HUNTER_CREDIT_COST_MICROS`), so no margin is claimed.

## Decisions that are the owner's

1. **Fix D1?** Campaign searches stop at half of what was authorized. Fixing it finds more and spends more.
2. **A test workspace**: which company, and who loads its area.
3. **Bids**: someone with a SAM.gov key checks the fields.
4. **The wallet**: whether to have one at all, its prices, its packs, what a trial gets, whether repeating searches move to it, and what becomes of today's Prospector limit.
