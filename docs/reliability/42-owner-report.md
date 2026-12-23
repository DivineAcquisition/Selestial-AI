# For Malik: what was found, what changed, what needs you

December 23, 2026. Nothing has been merged, deployed, sent, charged or released. One production setting was changed, at your request: Hunter is on. The details are in
`docs/reliability/41-end-to-end-reliability.md`.

## The one that matters today

**Selestial has never recorded a call booked on Cal.com.** Two things are broken, one behind the other:

1. Production refuses Cal.com's messages because their signature doesn't match. Two were refused on December 21. The
   likely cause is a different secret in Cal.com than in Convex. **Only you can fix this one**, in Cal.com.
2. Even an accepted booking stopped at the Setup funnel and never became a prospect or a GoHighLevel opportunity. This
   branch fixes that.

Check Cal.com itself for calls booked since December 9: anyone there is missing from Setup, Growth and GoHighLevel.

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
| 3 | Set the same secret in Cal.com's webhook and `CAL_WEBHOOK_SECRET` | No booking arrives, merged or not | Every call booked on your site |
| 4 | Keep `CONVEX_PROD_DEPLOY_KEY` in Claude's environment? | It stays; used here to read only | It can replace the live backend without the release checks, so a key for the test backend is safer |
| 5 | Hunter: turned on in production on December 23 at your request (Free plan, 50 credits) | It stays on | Prospector finding new businesses. Still blocked: the live rate card (`2026-12r`) has no price for any Prospector step, so its research waits for you to approve prices |
| 6 | Telnyx has $16.15. Top it up, and read the account warning there | It runs down | All texting |
| 7 | HighLevel's customer app: about 3,400 messages refused since December 15 | Nothing breaks today: no company is connected | The next company that connects HighLevel |

## What isn't proven

Nothing was run against a real sandbox account. Production was only read, apart from the Hunter switch. Every result is from automated tests against stand-ins. 27 of the 121 advertised rows have no test that names them, and eight
integrations are still planned. The platform should not be called fully operational until the sandbox pass in the
engineering report is done.
