# 15 · Turning the AI limit on, and taking it back

**Live since December 31, 2026** (#654). Steps 1 to 3 below are done: `prepare` opened December for all 33 companies, none was held, and the dearest had
used $6.66. The first real sends settled at what they cost, with no notices. Steps 4 to 7 are still to do. Recruiter's limit is $10, free or
paid; every other company has $45 (`PLAN_LIMITS_MICROS`). With today's routing an ordinary Recruiter month is projected at $18, so watch those
companies first. Anything else in 13 still needs the Owner's yes.

## Before deploying

1. **The Off paths** (11). Done: only watching posts on X is off.
2. **Prove the efficiency changes on real models.** They are what makes Operate fit: chat's cheaper first model, routine agent runs
   on the cheaper model, caching, and the check before daily looks. `AGENT_LEVEL2_ECONOMICAL` failed one case of its evaluation
   and stays off until it passes. An evaluation spends real money, up to $10 a month by its own limit.
3. **Set hard monthly limits in every provider's console**, and check that each key exists only in Convex.
4. **The contracts** (13). Done: there are none, and nobody is on Expand.
5. **The prices that came from older readings**. Done December 31, 2026, each from its own page.
6. **Add credit to two accounts.** On December 31, 2026 the keys production uses were out of prepaid credit at both. A failed call costs
   nothing.
   - **Google**: "prepayment credits are depleted". Clips and video reading fail until it is topped up.
   - **OpenRouter**: $10.00 bought, $9.95 used. GPT, Gemini, Grok, DeepSeek and Kimi in Company Chat don't answer, and Claude has no
     stand-in when Anthropic is down. Buy $15 or more at a time (11), and turn on automatic top-up under a monthly limit.
7. **What companies had used.** In December the dearest had used $6.38, and no cost was unknown, so nobody starts over the limit or on hold.

## Turning it on

| Step | Do | Check | Back out |
| --- | --- | --- | --- |
| 1 | Deploy to a preview backend with test data | `ai_ceiling` check runs. Staff page opens | delete the preview |
| 2 | Deploy to production early in a month, at a quiet hour. **The limit applies from this moment** | the next step, straight away | see below |
| 3 | `npx convex run aiBudget:prepare` | How many months are open and how many are held. Enter a cost for each held one, or its AI stays paused | none needed: it only counts |
| 4 | Link the workspaces of people who already had several (Platform economics lists them) | each shares one room | staff can't undo this by a button: ask engineering |
| 5 | Watch for a week: denials, open amounts, the daily comparison | no `ledger_mismatch`, no `overrun` | stop one model or provider |
| 6 | First provider invoice: enter it in Platform economics › Limits, invoices and shared workspaces | under $1 plus 2% apart | find the missing sends first |
| 7 | Approved offer limits (13), in the same place | trials and free offers stop at theirs | set it back; the old value is kept |

If step 2 lands late in a month, some companies will already be past $45 and their AI stops that day. The 1st to the 5th is safest.

## What to watch

- **Every day**: open notices in Platform economics. Anything urgent is also an incident in Operations.
- **Every week**: the dearest 10%, work sent again and again, calls whose cost nobody knows.
- **Every month**: each provider's invoice against the ledger.
- **Every 90 days**: read every price again. At 120 days a price is out of date and its work is refused; staff are told at 90.

## Taking it back

The old code has no limit at all, so **going back to it is not a safe state**. In order of preference:

1. Stop the one provider, model or company that is wrong. Everything else goes on.
2. Stop all paid AI (Platform economics › Stop all AI). Booking, scheduling, reminders, invoices, sign-in, billing and support pages
   go on, and agents' automatic work goes back to the rules.
3. Fix forward and deploy.
4. Only if the ledger itself breaks the app: stop all AI, wait until nothing is open, then redeploy the previous version **with every
   provider's key removed from Convex**. The ledger's tables stay, and are read again when the new code returns.

The schema only gains tables and optional fields, so the previous version runs on it. There is nothing to migrate back.
