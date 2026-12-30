# 15 · Turning the AI limit on, and taking it back

Nothing below has been done. Each step needs the Owner's yes.

## Before deploying

1. **Decide the Off paths** (11). Deploying as it is switches off pictures, clips, video reading, price research and Grok
   research. Either read each price and find a limit the provider enforces, or tell the companies that use them.
2. **Prove the efficiency changes on real models.** They are what makes Operate fit: chat's cheaper first model, routine agent runs
   on the cheaper model, caching, and the check before daily looks. `AGENT_LEVEL2_ECONOMICAL` failed one case of its evaluation
   and stays off until it passes. An evaluation spends real money, up to $10 a month by its own limit.
3. **Set hard monthly limits in every provider's console**, and check that each key exists only in Convex.
4. **Read the contracts** of Enterprise, Expand and Founding Partner companies against the limit (13).
5. **Read again the prices that came from older readings**: OpenRouter and its fee, OpenAI embeddings, ElevenLabs.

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
