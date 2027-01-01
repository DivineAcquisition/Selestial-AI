# Release checklist

Merging to `main` releases. Go through this before merging, for every change a person outside the team can see.
"Automatic" means a pull request fails without it. The rest needs someone to look.

## The trial works, start to finish

- [ ] **"A new owner's first day" passed, and wasn't skipped.** *Automatic.* A new owner signs up, starts the trial, adds a
      service and a client, takes a booking, hires a cleaner, connects Stripe and sends an invoice, on a real, throwaway
      backend (`tests/trial-owner`). If it is skipped, its key is missing: that is not a pass.
- [ ] **"Pull request readiness" is green.** *Automatic.* It is the one check that counts the others, and says which
      didn't run and why.
- [ ] **A change to the trial's path has a step in that test.** Sign-up, setup, billing, booking, hiring, invoices.
- [ ] **A flaky test has an issue before it is set aside.** It is never deleted, and never re-run until it passes.

## Every new screen and button

- [ ] **Loading** keeps the page's shape. A panel that is waiting never looks finished.
- [ ] **Empty** says what goes here and how to add the first one.
- [ ] **Failing** says so where the person is looking, with Retry. Nothing typed is lost.
- [ ] **Each button answers:** it shows it is working, can't be pressed twice, and ends in a result or an error.
      Errors go through `messageOf`. *Partly automatic:* `src/lib/app/error-words.test.ts`.
- [ ] **A read the page can do without** (a badge, a count) uses `useFrameRead`, so it can't take the page down.
      *Automatic for the menu and top bar:* `tests/journey/frame.journey.ts`.
- [ ] **Looked at on a phone and on a desktop**, as a new company with nothing in it. Nothing is cut off or covered.
- [ ] **Works with a keyboard**, and icons without words have a label.

For a large change, look over the whole app (ten minutes or more each):

```sh
npx vitest run --config tests/journey/sweep.config.ts tests/journey/every-page.sweep.ts
npx vitest run --config tests/journey/sweep.config.ts tests/journey/every-button.sweep.ts
EVERY_STATE=new npx vitest run --config tests/journey/sweep.config.ts tests/journey/every-state.sweep.ts    # then fails, silent
```

## It looks and reads like the same app

- [ ] **No new hardcoded colors.** *Automatic:* `src/lib/app/hardcoded-colors.test.ts`. Use a token.
- [ ] **Names come from [the glossary](docs/glossary.md).** *Automatic for page titles and directions:*
      `src/lib/app/names.test.ts`. Read buttons, emails and help pages yourself.
- [ ] **Shared parts are used** for the page header, cards, tables and empty states.

## Nothing is promised that doesn't work

- [ ] **"Available" means it was seen working end to end.** Otherwise it says "Coming soon", or isn't shown.
- [ ] **A new setting is in [the configuration list](docs/foundation/08-configuration.md)**, and the app says something
      sensible without it.
- [ ] **A new outside service is listed as a subprocessor** before it gets anyone's data (Staff › Trust › Providers).
- [ ] **A moved page keeps its old address** (`src/lib/app/moved-pages.ts`).

## After merging

- [ ] **"Release readiness" on `main` is green.** Until it is, the new version isn't published.
- [ ] **Production answers:** [the status page](https://status.selestial.io) and
      `https://stoic-gazelle-731.convex.site/health`.
- [ ] **The change was used once in production**, as the person it is for.
- [ ] **Something broke?** Roll back first: [Release checks, deployment and rollback](docs/launch/release-checks.md).

Telling customers about it is a separate step: [release notes](docs/releases/00-runbook.md).
