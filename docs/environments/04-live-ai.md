# Live AI on the sandbox

On the sandbox, agents use prepared responses until live AI is switched on **twice**: by the deployment and by a
Founder. The demo never uses live models.

## Switching it on

1. Convex dashboard (sandbox) › Environment variables:
   - `SANDBOX_LIVE_AI=on`
   - `SANDBOX_AI_SECRET`: a new random value, 32 characters or more, used nowhere else.
   - The model provider's key for the sandbox (a separate key from production's, with its own provider-side limit).
     Set it in the dashboard; never paste it into a chat or a file.
2. Sandbox panel › Health › Live AI › **Switch on**, and set the caps.

## Caps

Every model call passes the deployment's own check before it leaves, which sets aside the most the call may cost. Its real
cost takes that place once it is back, so calls started together can't pass the caps between them:

| Cap | Default | Most it can be set to |
| --- | --- | --- |
| Monthly | $50.00 | $1,000 |
| Daily | $5.00 | $100 |
| Output tokens per call | 8,000 | 64,000 |
| Models | any | a list you set |

At the monthly cap live AI pauses itself. Cost is worked out from the provider's own token counts and the model's
price; a model the registry does not know is charged at a high rate ($15 / $75 per million tokens), and a call whose
usage cannot be read is charged 5¢. **Emergency pause** is open to Developers; only a Founder can resume.

Not built: a per-person cap ($25/month per user was asked for). The network check cannot tell which person started a
call, so it is not enforced; the environment's daily and monthly caps are. Per-task limits stay with each agent's own
task budget. Set a matching limit at the provider too, as a second line.
