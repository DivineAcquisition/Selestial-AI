# Production checks

Checkly looks at production from outside, as a visitor would, and emails when something stops working. The checks are code:
`monitoring/` holds all of them, and a check changed by hand in Checkly is put back by the next deploy.

| Check | How often | What it proves |
|---|---|---|
| Seven addresses (`checks/pages.check.ts`) | Every 2 minutes, from one US coast and then the other | The marketing site, sign-in, sign-up, booking and application pages, the status page and the backend's `/health` at both addresses each answer `200` within 10 seconds |
| A new owner can sign up (`checks/new-owner.check.ts`) | Every hour | In a real browser: from the marketing site to the last step of sign-up, on a desktop and a phone; sign-in is ready; the booking and application pages get an answer from the backend |
| Vercel's look at the backend (heartbeat) | Every 5 minutes, 10 of grace | `/api/watch` is still checking in. **Off** until its address is in Vercel (`06-heartbeat.md`) |

A check that fails is tried once more from the other coast before anyone is told. Checkly also writes when it recovers.

## What they don't do

- **Nothing is sent.** Sign-up is filled in and stops with "Create account" ready to press. No account, booking, application
  or message is made, and no company's page is opened: the two customer pages are asked for a company that doesn't exist.
- So they don't prove that an account is created, a booking is taken or a hire goes through. CI does that for every pull
  request, on a throwaway backend (`tests/trial-owner`). Doing it on production needs a decision first: how test accounts
  are marked, kept out of the numbers and cleaned up.

Sign-up's steps are shared with CI (`checks/sign-up.mjs`), so a change to those pages fails the pull request rather than the
monitor. The cookie notice, the sign-in page and the "isn't available" words aren't: change them here too.

## Limits

Sized for Checkly's free plan: 10 monitors (8 used), every 2 minutes at most, and 1,000 browser runs a month. Once an hour is
about 744, and each second try is one more. Past 1,000 the browser check stops until the next month; the seven addresses go on.

## Changing a check

```
cd monitoring && npm ci
npx checkly login
npm run try        # runs every check once on Checkly's machines and schedules nothing
npm run preview    # what a deploy would change
npm run deploy     # puts it on its schedule
```

Who is told is in `checks/alerts.ts`. Alerts must not go through Selestial's own Resend account: when that is what broke,
nobody would hear.
