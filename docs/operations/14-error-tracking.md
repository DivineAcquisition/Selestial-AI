# Error tracking: seeing what broke, without seeing who it broke for

Selestial already counts failures itself: a kind, an area and a page, with no words (`convex/clientFailures.ts`,
docs/reliability/04-errors.md). That says *that* something breaks. Sentry says *where in the code*, and shows the
minute before it. It is **built and switched off**: without `NEXT_PUBLIC_SENTRY_DSN`, no Sentry code is loaded and
nothing is sent.

Code: `src/lib/monitor` (`scrub.ts` decides what may leave), `src/components/app/error-monitor.tsx`,
`src/instrumentation.ts`. Tests: `src/lib/monitor/*.test.ts` and `tests/journey/error-tracking.journey.ts`, which breaks
a real page full of client records and reads everything the browser would send. `tests/backend/customer-links.mjs` does the
same for the links below, against a throwaway Convex deployment.

## Where it runs

In the browser and on the server, on:

- **The workspace**, `/app`. That includes creating the company, setup and the trial.
- **Four links sent to people**: `/c/quote`, `/c/pay`, `/c/sign` and `/c/portal` (the cleaner's own page). Their reports are
  named `link.quote`, `link.pay`, `link.sign` and `link.portal`, followed by what failed, and they say less (below).

The public site, booking and application pages, sign-in, invitations, staff pages and every other link never start it.

## What is sent

Nothing, until something breaks. Then:

| Sent | Not sent |
|---|---|
| The error's type and where in the code it happened | Names of people, emails, phone numbers, and anything in quotes, where they can be recognised in an error's words |
| The page as a pattern (`/app/clients/:id`) | The rest of the address: ids, tokens, everything after `?` or `#` |
| The area, the kind of failure and the release | Who is signed in, which company, IP address, cookies, headers |
| Convex's number for the failed call, to find it in Convex's logs | What was sent to or answered by any call |
| Which pages and calls came just before | What was pressed or typed |
| A recording of the minute before and what follows, with every word replaced by `*` and every picture left out | Anything in an element's attributes beyond its looks: labels, links, values |

**On the four links, less is sent.** The words of an error are left out whole: only the name of the Convex function that
failed, or React's own error number, is kept. Nothing is recorded, not even with words replaced. The link's token is never
sent, because the page goes as `/c/pay/:id`.

**One limit, in the workspace.** An error's words are cleaned by pattern. A name written into an error message without quotes would get
through. Selestial's own errors don't put names in messages, and refusals written for a person are not sent at all.
Ids and tokens of 16 characters or more are removed. One with no digit that happens to read like words could be missed, about
1 in 600 random ones.

## Switching it on

1. Create a project in Sentry for a Next.js app. The organization only lets owners and managers create one today.
2. In the project's settings, under Security & Privacy, switch on **Prevent Storing of IP Addresses** and keep **Data
   Scrubber** on. Selestial doesn't send an address, but every web request arrives from one.
3. List Sentry as a subprocessor **first**: Staff › Trust › Providers, status "In use". Suggested words:
   *Purpose:* "Finding and fixing errors in the Selestial app". *Data it handles:* "Where in the app an error happened and
   a recording of the screen with all words and pictures hidden (no recording on customers' links). Not names, messages or records."
   Check whether your agreements promise customers notice before a new subprocessor starts.
4. Set `NEXT_PUBLIC_SENTRY_DSN` in Vercel, for Production only, and redeploy.
5. In Sentry, add an alert for a new issue, sent to whoever is on call.

To switch it off, remove the setting and redeploy.

## Not done

- **Readable code positions.** The live code is compressed, so Sentry names compressed files and lines. Readable ones need
  source maps sent at build time with a Sentry token in Vercel.
- **Errors inside Convex.** Convex can report its own exceptions to Sentry from its dashboard, but it sends them as they are,
  words included, and nothing here can clean them first. It is left off. A call that fails on someone's screen is still
  reported, with the number to look it up in Convex's logs.
