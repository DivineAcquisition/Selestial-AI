# For Malik: what was found, what changed, what needs you

December 23, 2026. Nothing has been merged, deployed, sent, charged or released. The details are in
`docs/reliability/41-end-to-end-reliability.md`.

## The one that matters today

**Since December 9, calls booked on Cal.com have not reached your pipeline.** The booking was saved in the Setup funnel
and stopped there: no prospect in Growth, no opportunity in GoHighLevel, so no follow-up from it. Both live booking pages
use Cal.com. This branch fixes it for new bookings, and gives you a list of the missed ones to file with a tick.

## What else changed

- **Agent health tells the truth.** One failed run out of one now shows as a problem, not "Healthy".
- **Work isn't dropped when the AI is down.** The built-in workflows keep it, and interrupted work picks up by itself.
- **Every agent says what it can do now and what is missing**, action by action, with the button that fixes it.
- **"Connected" no longer means "working".** An integration is healthy only when it worked recently.
- **Old texts are never sent late.** A held text closes unsent after three days, or a week if you paused it.
- **Your Quality setting is respected.** Quality used to sign off corrections even with that switched off.
- **Sales no longer shows a Google Ads switch that did nothing.** That work is in Marketing.
- **Staff has a Testing Center**: what is proven for each thing we advertise, and safe checks that leave nothing behind.

## What needs you

| # | Decision | If you don't answer | What it affects |
| --- | --- | --- | --- |
| 1 | In GoHighLevel, which workflows on the pipeline's stages should be on? | Don't merge yet | Once live, each new Cal.com booking lands on "3. Call Booked", and anything active there will message the person |
| 2 | May this be merged, which also deploys it? | It waits | Everything above |
| 3 | After it is live, file the missed bookings? | They stay listed, unfiled | Filing sends nothing to anyone |
| 4 | Remove `CONVEX_PROD_DEPLOY_KEY` from Claude's environment? | Recommended now | It can replace the live backend. It was found here and not used |
| 5 | Hunter's written permission for platform use | Stays off; imported lists work | Prospector finding new businesses |
| 6 | Telnyx: the balance and the account warning | Not checked from here | All texting |

## What isn't proven

No live company data, provider account or balance was looked at, and nothing was run against a real sandbox account. Every
result is from automated tests against stand-ins. 27 of the 121 advertised rows have no test that names them, and eight
integrations are still planned. The platform should not be called fully operational until the sandbox pass in the
engineering report is done.
